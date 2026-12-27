import { encodeTimetable, type Timetable } from '@transit/engine';

export const hm = (h: number, m = 0): number => h * 3600 + m * 60;
export const KM_LON = 1000 / (111_320 * Math.cos((33.8 * Math.PI) / 180));

/** Four stations on a line, 1 km apart, a train every 10 minutes each way from 08:00. */
export function lineNetwork(): Timetable {
  const names = ['Alpha Station', 'Beta Station', 'Gamma Station', 'Delta Wharf'];
  const stop = (i: number) => ({ id: `P${i}`, name: names[i]!, lat: -33.8, lon: 151 + i * KM_LON });
  const trips = (prefix: string) => Array.from({ length: 40 }, (_, i) => {
    const t = [0, 240, 480, 720].map((o) => hm(8) + i * 600 + o);
    return { tripId: `${prefix}-${i}`, serviceIndex: 0, arr: t, dep: t };
  });
  return {
    formatVersion: 1, generatedAt: '2026-12-08T00:00:00Z', stops: [0, 1, 2, 3].map(stop),
    routes: [{ id: 'R', shortName: 'L1', longName: 'Line', mode: 'rail' }],
    services: [{ id: 'WK', weekdays: [true, true, true, true, true, true, true], startDate: 20260101, endDate: 20261231, added: [], removed: [] }],
    patterns: [
      { routeIndex: 0, stops: [0, 1, 2, 3], trips: trips('F') },
      { routeIndex: 0, stops: [3, 2, 1, 0], trips: trips('B') },
    ],
  } as Timetable;
}

export const near = (i: number) => ({ lat: -33.8004, lon: 151 + i * KM_LON, name: `Place ${i}` });

/** The fixture as timetable.bin bytes. */
export const fixtureBytes = (): Uint8Array => encodeTimetable(lineNetwork());
