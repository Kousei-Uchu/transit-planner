// Turns `osmium export` output for amenity=parking into data/carparks.json (v200). Run by scripts/extract-osm.sh.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseParkingFeature } from '../../../packages/app-core/src/driveWalk';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('usage: build-carparks.ts parking.geojsonseq carparks.json');
const parks = readFileSync(input, 'utf8').split('\n').flatMap((line) => parseParkingFeature(line) ?? []);
if (parks.length === 0) throw new Error('No car parks found; nothing written.');
writeFileSync(output, JSON.stringify({ formatVersion: 1, parks }));
console.log(`${parks.length} car parks written to ${output}`);
