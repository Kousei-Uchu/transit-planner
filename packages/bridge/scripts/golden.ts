// Writes packages/bridge/golden/v1/: cases.json (calls and the TypeScript engine's replies) and fixture-timetable.bin.
// Run with `npm run golden` after changing the engine on purpose; the bridge tests fail while the files are stale.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GOLDEN_VERSION, makeGolden } from '../test/goldenCases';
import { fixtureBytes } from '../test/fixtureNetwork';

const dir = fileURLToPath(new URL(`../golden/v${GOLDEN_VERSION}/`, import.meta.url));
mkdirSync(dir, { recursive: true });
writeFileSync(`${dir}cases.json`, `${JSON.stringify(makeGolden(), null, 1)}\n`);
writeFileSync(`${dir}fixture-timetable.bin`, fixtureBytes());
console.log(`Wrote ${dir}cases.json and fixture-timetable.bin`);
