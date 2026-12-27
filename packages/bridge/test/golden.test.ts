import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GOLDEN_VERSION, makeGolden } from './goldenCases';
import { fixtureBytes } from './fixtureNetwork';

const dir = fileURLToPath(new URL(`../golden/v${GOLDEN_VERSION}/`, import.meta.url));

describe('golden cases for the Swift app', () => {
  it('are current: the files match what the engine gives now (run `npm run golden` after a deliberate change)', () => {
    expect(JSON.parse(readFileSync(`${dir}cases.json`, 'utf8'))).toEqual(makeGolden());
    expect(new Uint8Array(readFileSync(`${dir}fixture-timetable.bin`))).toEqual(fixtureBytes());
  });

  it('cover every method, a success and an error', () => {
    const cases = makeGolden();
    for (const m of ['info', 'searchPlaces', 'plan', 'planMultiStop']) expect(cases.some((c) => c.method === m)).toBe(true);
    expect(cases.some((c) => (c.reply as { ok: boolean }).ok === false)).toBe(true);
    const legs = cases.flatMap((c) => ((c.reply as { result?: { journeys?: { legs: { kind: string }[] }[] } }).result?.journeys ?? []).flatMap((j) => j.legs));
    expect(new Set(legs.map((l) => l.kind))).toEqual(new Set(['walk', 'transit']));
  });
});
