import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { TransitEngine, decodeTimetable, encodeTimetable, type Timetable } from '@transit/engine';
import { compileGtfs } from '../src/compile';

// A is pick-up only, C is set-down only, and B is a timing point: the run stops there but nobody gets on or off.
const FEED = {
  'routes.txt': 'route_id,route_short_name,route_long_name,route_type\nR,T1,Line,2\n',
  'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWK,1,1,1,1,1,1,1,20260101,20281231\n',
  'calendar_dates.txt': 'service_id,date,exception_type\n',
  'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon\nA,A,-33.8,151.00\nB,B,-33.8,151.05\nC,C,-33.8,151.10\n',
  'trips.txt': 'route_id,service_id,trip_id\nR,WK,limited\nR,WK,ordinary\n',
  'stop_times.txt':
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type\n' +
    'limited,08:00:00,08:00:00,A,1,0,1\nlimited,08:10:00,08:10:00,B,2,1,1\nlimited,08:20:00,08:20:00,C,3,1,0\n' +
    'ordinary,09:00:00,09:00:00,A,1,0,0\nordinary,09:10:00,09:10:00,B,2,0,0\nordinary,09:20:00,09:20:00,C,3,0,0\n',
};

it('boards and leaves a run only where its timetable allows, also after packing', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gtfs-rules-'));
  const dir = join(root, 'feed');
  mkdirSync(dir);
  for (const [file, text] of Object.entries(FEED)) writeFileSync(join(dir, file), text);
  const outPath = join(root, 'timetable.json');
  await compileGtfs({ feedDirs: [dir], outPath, log: () => undefined });
  const built = JSON.parse(readFileSync(outPath, 'utf8')) as Timetable;
  expect(built.patterns).toHaveLength(2);

  for (const timetable of [built, decodeTimetable(encodeTimetable(built))]) {
    const engine = new TransitEngine(timetable);
    const first = (from: number, to: number) =>
      engine
        .plan({ origin: timetable.stops[from]!, destination: timetable.stops[to]!, date: '2027-01-02', departAt: 7 * 3600 + 3000, maxDirectWalkM: 0 })
        .flatMap((j) => j.legs)
        .find((l) => l.kind === 'transit');
    expect(first(0, 2)).toMatchObject({ tripId: 'feed:limited' });
    expect(first(0, 1)).toMatchObject({ tripId: 'feed:ordinary' }); // cannot get off the 8:00 at B
    expect(first(1, 2)).toMatchObject({ tripId: 'feed:ordinary' }); // nor get on it there
  }
});
