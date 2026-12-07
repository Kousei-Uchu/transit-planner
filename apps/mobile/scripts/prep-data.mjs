// Copies the compiled timetable into the app so Metro bundles it. Run by `npm start`.
// Make the files first (from the repo root): npm run compile-gtfs, then npm run pack-timetable.
import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const data = resolve(here, '../../../data');
const assets = resolve(here, '../assets');
const bin = resolve(data, 'timetable.bin');
const shapes = resolve(data, 'timetable.shapes.json');

if (!existsSync(bin)) {
  console.error(`Missing ${bin}.\nFrom the repo root run:\n  npm run compile-gtfs -- --out data/timetable.json data/gtfs/complete\n  npm run pack-timetable`);
  process.exit(1);
}
copyFileSync(bin, resolve(assets, 'timetable.bin'));
if (existsSync(shapes)) copyFileSync(shapes, resolve(assets, 'shapes.dat'));
else {
  console.warn('No timetable.shapes.json: lines will run stop to stop. Recompile to create it.');
  writeFileSync(resolve(assets, 'shapes.dat'), '{"formatVersion":1,"shapes":{}}');
}
console.log('Timetable copied into apps/mobile/assets.');
