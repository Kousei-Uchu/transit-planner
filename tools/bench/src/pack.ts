/** Converts data/timetable.json to the compact binary format and reports size and decode time.
 *  Usage: npm run pack-timetable -- [in.json] [out.bin] */
import { readFileSync, writeFileSync } from 'node:fs';
import { decodeTimetable, encodeTimetable, type Timetable } from '@transit/engine';

const input = process.argv[2] ?? 'data/timetable.json';
const output = process.argv[3] ?? 'data/timetable.bin';
const mb = (n: number): string => (n / 1048576).toFixed(1);

const text = readFileSync(input, 'utf8');
let t = performance.now();
const tt = JSON.parse(text) as Timetable;
console.log(`JSON ${mb(text.length)} MB, parse ${Math.round(performance.now() - t)} ms`);
t = performance.now();
const bin = encodeTimetable(tt);
console.log(`encode ${Math.round(performance.now() - t)} ms`);
writeFileSync(output, bin);
t = performance.now();
const back = decodeTimetable(bin);
console.log(`binary ${mb(bin.length)} MB (${((bin.length / text.length) * 100).toFixed(0)}% of JSON), decode ${Math.round(performance.now() - t)} ms`);
const same = back.patterns.length === tt.patterns.length && back.stops.length === tt.stops.length &&
  back.patterns.every((p, i) => p.trips.length === (tt.patterns[i] as typeof p).trips.length);
console.log(same ? 'Counts match.' : 'MISMATCH in counts!');
process.exit(same ? 0 : 1);
