import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TransitEngine, decodePolyline, type Timetable } from '@transit/engine';
import { compileGtfs, modeFromRouteType, parseTime } from '../src/compile';
import { parseCsvLine } from '../src/csv';

const silent = (): void => undefined;

/** Writes a feed folder named `name` under a fresh temp directory and returns its path. */
function writeFeed(name: string, files: Record<string, string>): { root: string; dir: string } {
  const root = mkdtempSync(join(tmpdir(), 'gtfs-test-'));
  const dir = join(root, name);
  mkdirSync(dir);
  for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content);
  return { root, dir };
}

// A tiny feed that exercises the awkward parts of real GTFS:
// - a byte order mark and a quoted field containing a comma (routes.txt)
// - a station row (location_type 1), a stop outside the box and a stop nobody serves
// - stop_times rows out of sequence order
// - one trip whose times go backwards
const DEMO_FEED = {
  'routes.txt':
    '\uFEFFroute_id,route_short_name,route_long_name,route_type\n' + 'R1,T1,"North Line, Express",2\n',
  'calendar.txt':
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
    'WK,1,1,1,1,1,0,0,20260101,20261231\n',
  'calendar_dates.txt': 'service_id,date,exception_type\n' + 'WK,20261224,2\n',
  'stops.txt':
    'stop_id,stop_name,stop_lat,stop_lon,location_type,wheelchair_boarding,parent_station\n' +
    'S1,Alpha,-33.8,151.000,0,1,ST1\n' + // a platform of station ST1
    'S2,Beta,-33.8,151.022,0,,\n' +
    'S3,Gamma,-33.8,151.044,0,2,\n' +
    'S4,Faraway,-40.0,151.000,0,,\n' + // outside the bounding box
    'S5,Unserved,-33.8,151.100,0,,\n' + // inside the box but no trip stops here
    'ST1,Alpha Station,-33.8,151.000,1,,\n', // station, not boardable
  'trips.txt':
    'route_id,service_id,trip_id\n' + 'R1,WK,T1\n' + 'R1,WK,T2\n' + 'R1,WK,TBAD\n',
  'stop_times.txt':
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
    'T1,08:00:00,08:00:00,S1,1\n' +
    'T1,08:05:00,08:05:00,S2,2\n' +
    'T1,08:10:00,08:10:00,S3,3\n' +
    // T2 is deliberately out of order and passes through the faraway stop.
    'T2,08:40:00,08:40:00,S3,4\n' +
    'T2,08:30:00,08:30:00,S1,1\n' +
    'T2,08:32:00,08:32:00,S4,2\n' +
    'T2,08:35:00,08:35:00,S2,3\n' +
    // Time goes backwards between stops: this trip must be dropped.
    'TBAD,09:00:00,09:00:00,S1,1\n' +
    'TBAD,08:00:00,08:00:00,S2,2\n',
};

describe('route shapes', () => {
  it('writes simplified shapes keyed by pattern index, only for shapes trips use', async () => {
    const { root, dir } = writeFeed('shaped', {
      ...DEMO_FEED,
      'trips.txt': 'route_id,service_id,trip_id,shape_id\nR1,WK,T1,SH1\nR1,WK,T2,SH1\nR1,WK,TBAD,SH1\n',
      'shapes.txt':
        'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n' +
        'SH1,-33.8,151.044,3\nSH1,-33.8,151.000,1\nSH1,-33.8,151.022,2\nUNUSED,-33.9,151.0,1\n',
    });
    const outPath = join(root, 'out', 'timetable.json');
    await compileGtfs({ feedDirs: [dir], outPath, log: silent });
    const shapes = JSON.parse(readFileSync(join(root, 'out', 'timetable.shapes.json'), 'utf8')) as { shapes: Record<string, string> };
    expect(Object.keys(shapes.shapes)).toEqual(['0']);
    const decoded = decodePolyline(shapes.shapes['0'] as string);
    expect(decoded[0]).toMatchObject({ lat: -33.8, lon: 151 });
    expect(decoded[decoded.length - 1]?.lon).toBeCloseTo(151.044, 5);
  });
});

describe('compileGtfs', () => {
  it('compiles a feed and reports accurate statistics', async () => {
    const { root, dir } = writeFeed('demo', DEMO_FEED);
    const outPath = join(root, 'out', 'timetable.json');

    const stats = await compileGtfs({ feedDirs: [dir], outPath, log: silent });

    expect(stats).toEqual({
      stops: 3, // S4 is out of the box, S5 is unserved, ST1 is a station
      routes: 1,
      services: 1,
      patterns: 1, // T1 and T2 share one pattern once S4 is cropped
      trips: 2,
      droppedTrips: 1, // TBAD
      droppedOutsideArea: 0,
      droppedBadTimes: 1,
      overtakingPatterns: 0,
    });
  });

  it('writes valid JSON with prefixed ids, parsed fields and sorted trips', async () => {
    const { root, dir } = writeFeed('demo', DEMO_FEED);
    const outPath = join(root, 'timetable.json');
    await compileGtfs({ feedDirs: [dir], outPath, log: silent });

    const timetable = JSON.parse(readFileSync(outPath, 'utf8')) as Timetable;

    expect(timetable.formatVersion).toBe(1);
    expect(timetable.stops.map((s) => s.id)).toEqual(['demo:S1', 'demo:S2', 'demo:S3']);
    expect(timetable.stops[0].wheelchair).toBe(1);
    expect(timetable.stops[1].wheelchair).toBeUndefined();
    expect(timetable.stops[2].wheelchair).toBe(2);
    // parent_station is kept (prefixed like ids) so alerts that name the station can be matched; stops without one have no field
    expect(timetable.stops[0].parent).toBe('demo:ST1');
    expect(timetable.stops[1].parent).toBeUndefined();

    expect(timetable.routes[0]).toEqual({
      id: 'demo:R1',
      shortName: 'T1',
      longName: 'North Line, Express',
      mode: 'rail',
    });

    expect(timetable.services[0].weekdays).toEqual([false, true, true, true, true, true, false]);
    expect(timetable.services[0].removed).toEqual([20261224]);

    const [pattern] = timetable.patterns;
    expect(pattern.stops).toEqual([0, 1, 2]);
    expect(pattern.trips.map((t) => t.tripId)).toEqual(['demo:T1', 'demo:T2']);
    // T2's rows were out of order in the file, so its times prove the sequence sort worked.
    expect(pattern.trips[1].dep).toEqual([8 * 3600 + 30 * 60, 8 * 3600 + 35 * 60, 8 * 3600 + 40 * 60]);
  });

  it('produces a timetable the engine can route on (end to end)', async () => {
    const { root, dir } = writeFeed('demo', DEMO_FEED);
    const outPath = join(root, 'timetable.json');
    await compileGtfs({ feedDirs: [dir], outPath, log: silent });
    const engine = new TransitEngine(JSON.parse(readFileSync(outPath, 'utf8')) as Timetable);

    const origin = { lat: -33.8005, lon: 151.0 };
    const destination = { lat: -33.8005, lon: 151.044 };

    const early = engine.plan({ origin, destination, date: '2026-12-03', departAt: 7 * 3600 + 55 * 60 });
    const ride = early[0].legs.find((leg) => leg.kind === 'transit');
    expect(ride?.departSec).toBe(8 * 3600);
    expect(ride?.arriveSec).toBe(8 * 3600 + 10 * 60);

    const later = engine.plan({ origin, destination, date: '2026-12-03', departAt: 8 * 3600 + 10 * 60 });
    const laterRide = later[0].legs.find((leg) => leg.kind === 'transit');
    expect(laterRide?.departSec).toBe(8 * 3600 + 30 * 60);

    // The removed date has no service, and Saturday is not in the weekly pattern.
    expect(engine.plan({ origin, destination, date: '2026-12-24', departAt: 7 * 3600 })).toEqual([]);
    expect(engine.plan({ origin, destination, date: '2026-12-05', departAt: 7 * 3600 })).toEqual([]);
  });

  it('merges several feeds without id collisions', async () => {
    const first = writeFeed('trains', DEMO_FEED);
    const second = writeFeed('buses', DEMO_FEED);
    const outPath = join(first.root, 'merged.json');

    await compileGtfs({ feedDirs: [first.dir, second.dir], outPath, log: silent });
    const timetable = JSON.parse(readFileSync(outPath, 'utf8')) as Timetable;

    expect(timetable.stops.map((s) => s.id)).toEqual([
      'trains:S1',
      'trains:S2',
      'trains:S3',
      'buses:S1',
      'buses:S2',
      'buses:S3',
    ]);
    expect(timetable.routes.map((r) => r.id)).toEqual(['trains:R1', 'buses:R1']);
  });

  it('fails loudly when stop_times.txt is not grouped by trip', async () => {
    const { root, dir } = writeFeed('broken', {
      ...DEMO_FEED,
      'stop_times.txt':
        'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
        'T1,08:00:00,08:00:00,S1,1\n' +
        'T2,08:30:00,08:30:00,S1,1\n' +
        'T1,08:05:00,08:05:00,S2,2\n', // T1 again after T2
    });

    await expect(
      compileGtfs({ feedDirs: [dir], outPath: join(root, 'x.json'), log: silent }),
    ).rejects.toThrow(/not grouped by trip_id/);
  });

  it('counts overtaking only between trips of the same service, and splits drop reasons', async () => {
    const feed = (secondService: string) =>
      writeFeed('ovt', {
        'routes.txt': 'route_id,route_short_name,route_long_name,route_type\nR1,B1,Bus,3\n',
        'calendar.txt':
          'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
          'WK,1,1,1,1,1,0,0,20260101,20261231\n' +
          'WE,0,0,0,0,0,1,1,20260101,20261231\n',
        'stops.txt':
          'stop_id,stop_name,stop_lat,stop_lon,location_type\n' +
          'S1,Alpha,-33.8,151.000,0\nS2,Beta,-33.8,151.022,0\nS4,Faraway,-40.0,151.000,0\n',
        'trips.txt':
          'route_id,service_id,trip_id\n' +
          'R1,WK,SLOW\n' +
          `R1,${secondService},FAST\n` +
          'R1,WK,REGIONAL\n',
        'stop_times.txt':
          'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
          'SLOW,08:00:00,08:00:00,S1,1\nSLOW,08:30:00,08:30:00,S2,2\n' +
          'FAST,08:10:00,08:10:00,S1,1\nFAST,08:20:00,08:20:00,S2,2\n' +
          'REGIONAL,09:00:00,09:00:00,S4,1\nREGIONAL,09:10:00,09:10:00,S1,2\n',
      });

    const different = feed('WE');
    const a = await compileGtfs({ feedDirs: [different.dir], outPath: join(different.root, 'o.json'), log: silent });
    expect(a.overtakingPatterns).toBe(0); // weekday and weekend trips never meet
    expect(a.droppedOutsideArea).toBe(1);
    expect(a.droppedBadTimes).toBe(0);

    const same = feed('WK');
    const b = await compileGtfs({ feedDirs: [same.dir], outPath: join(same.root, 'o.json'), log: silent });
    expect(b.overtakingPatterns).toBe(1); // the fast trip overtakes the slow one on the same days
  });

  it('crops to a custom bounding box', async () => {
    const { root, dir } = writeFeed('demo', DEMO_FEED);
    const outPath = join(root, 'cropped.json');

    // Box that only contains S1 and S2, so every trip keeps two stops.
    const stats = await compileGtfs({
      feedDirs: [dir],
      outPath,
      bbox: { minLat: -33.9, minLon: 150.9, maxLat: -33.7, maxLon: 151.03 },
      log: silent,
    });

    expect(stats.stops).toBe(2);
    expect(stats.trips).toBe(2);
  });
});

describe('helpers', () => {
  it('parses GTFS times, including after-midnight hours', () => {
    expect(parseTime('08:30:15')).toBe(30_615);
    expect(parseTime('25:10:00')).toBe(90_600);
    expect(parseTime('')).toBe(-1);
    expect(parseTime('8:30')).toBe(-1);
    expect(parseTime('aa:bb:cc')).toBe(-1);
  });

  it('maps standard and TfNSW extended route types to modes', () => {
    expect(modeFromRouteType(2)).toBe('rail');
    expect(modeFromRouteType(401)).toBe('metro');
    expect(modeFromRouteType(700)).toBe('bus');
    expect(modeFromRouteType(712)).toBe('bus');
    expect(modeFromRouteType(900)).toBe('tram');
    expect(modeFromRouteType(4)).toBe('ferry');
    expect(modeFromRouteType(1000)).toBe('ferry');
    expect(modeFromRouteType(1700)).toBe('other');
  });

  it('parses quoted CSV fields', () => {
    expect(parseCsvLine('a,"b,c",d')).toEqual(['a', 'b,c', 'd']);
    expect(parseCsvLine('a,"say ""hi""",')).toEqual(['a', 'say "hi"', '']);
  });
});

describe('compileGtfs input checks', () => {
  it('fails clearly when the feed folder is missing files', async () => {
    const { root, dir } = writeFeed('empty', {});
    await expect(
      compileGtfs({ feedDirs: [dir], outPath: join(root, 'o.json'), log: silent }),
    ).rejects.toThrow(/missing routes\.txt/);
  });

  it('fails clearly when no trips survive the crop', async () => {
    const { root, dir } = writeFeed('demo', DEMO_FEED);
    await expect(
      compileGtfs({
        feedDirs: [dir],
        outPath: join(root, 'o.json'),
        bbox: { minLat: 10, minLon: 10, maxLat: 11, maxLon: 11 },
        log: silent,
      }),
    ).rejects.toThrow(/No trips were kept/);
  });
});
