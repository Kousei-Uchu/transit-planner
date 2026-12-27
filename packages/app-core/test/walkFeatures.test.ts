import { describe, expect, it } from 'vitest';
import type { PathCrossing } from '@transit/engine';
import { crossingFeatures, crossingSituations, implicitCrossingSituations, junctionFeatures, noFootpathSituations, sharedPathSituations } from '../src/walkFeatures';
import { buildManoeuvres } from '../src/guidance';

const c = (node: number, kind: PathCrossing['kind'], alongM: number): PathCrossing => ({ node, kind, alongM, lat: -33.9, lon: 151.2 });

describe('walk graph crossings for guidance', () => {
  const crossings = [c(7, 'signals', 40), c(9, 'zebra', 90), c(11, 'marked', 120), c(13, 'uncontrolled', 200), c(15, 'unmarked', 260)];

  it('maps each kind to a situation, with the graph node as a stable id', () => {
    expect(crossingSituations(crossings)).toEqual([
      { id: 'n7', kind: 'signals', alongM: 40 },
      { id: 'n9', kind: 'zebra', alongM: 90 },
      { id: 'n11', kind: 'zebra', alongM: 120 },
      { id: 'n13', kind: 'uncontrolled', alongM: 200 },
      { id: 'n15', kind: 'uncontrolled', alongM: 260 },
    ]);
  });

  it('maps a rail crossing to the rail situation, with its own wording (v85)', async () => {
    expect(crossingSituations([c(21, 'rail', 300)])).toEqual([{ id: 'n21', kind: 'rail', alongM: 300 }]);
    const { decideCrossingPrompt, standardSettings, INITIAL_CROSSING_STATE } = await import('../src/crossings');
    const d = decideCrossingPrompt(crossingSituations([c(21, 'rail', 300)]), { alongM: 292, accuracyM: 5 }, standardSettings(), INITIAL_CROSSING_STATE, 0);
    expect(d.prompt?.speech).toBe('Rail crossing ahead. Listen for trains.');
    expect(d.prompt?.kinds).toEqual(['rail']);
  });

  it('maps each kind to a path feature', () => {
    expect(crossingFeatures(crossings).map((f) => f.kind)).toEqual(['signals', 'zebra', 'zebra', 'crossing', 'crossing']);
    expect(crossingFeatures([])).toEqual([]);
  });

  it('lets a turn at the lights be described by them', () => {
    // North 60 m, then east: the turn is at the signals 60 m along.
    const path = [{ lat: -33.9, lon: 151.2 }, { lat: -33.9 + 0.00054, lon: 151.2 }, { lat: -33.9 + 0.00054, lon: 151.2 + 0.0005 }];
    const m = buildManoeuvres(path, crossingFeatures([c(1, 'signals', 60)]));
    const turn = m.find((x) => x.kind === 'turn')!;
    expect(turn.reference).toMatchObject({ kind: 'landmark', feature: { kind: 'signals' } });
  });
});

describe('junctions from a real routed walk drive "the third street on the left"', () => {
  it('counts the side streets from the graph and picks them as the reference', async () => {
    const { buildWalkGraph, WalkRouter } = await import('@transit/engine');
    const LAT0 = -33.884, LON0 = 151.206, STEP = 0.0009;
    const nid = (r: number, c: number): number => 1000 + r * 10 + c;
    const list: import('@transit/engine').OsmElement[] = [];
    for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) list.push({ type: 'node', id: nid(r, c), lat: LAT0 + r * STEP, lon: LON0 + c * STEP });
    let w = 1;
    for (let r = 0; r < 10; r++) list.push({ type: 'way', id: w++, nodes: Array.from({ length: 10 }, (_, c) => nid(r, c)), tags: { highway: 'residential' } });
    for (let c = 0; c < 10; c++) list.push({ type: 'way', id: w++, nodes: Array.from({ length: 10 }, (_, r) => nid(r, c)), tags: { highway: 'residential' } });
    const router = new WalkRouter(buildWalkGraph(list).graph);
    const walk = router.walk({ lat: LAT0, lon: LON0 }, { lat: LAT0 + 5 * STEP, lon: LON0 + 3 * STEP })!;
    const manoeuvres = buildManoeuvres(walk.path, junctionFeatures(walk.junctions));
    const turn = manoeuvres.find((m) => m.kind === 'turn')!;
    expect(turn.turn).toMatch(/left/);
    expect(turn.reference).toEqual({ kind: 'count', n: 3, side: 'left' });
  });
});

describe('implicit crossings for guidance (v79)', () => {
  it('become situations of their own kind, with ids that never collide with a mapped crossing', () => {
    const imp = [{ node: 7, roadClass: 'local' as const, alongM: 55, lat: -33.9, lon: 151.2 }];
    expect(implicitCrossingSituations(imp)).toEqual([{ id: 'i7', kind: 'implicit', alongM: 55 }]);
    expect(crossingSituations([c(7, 'zebra', 55)])[0]!.id).toBe('n7');
    expect(implicitCrossingSituations([])).toEqual([]);
  });
});

describe('slip lanes and shared paths as situations (v85)', () => {
  it('maps a slip crossing, mapped or not, to the slip situation', () => {
    expect(crossingSituations([{ ...c(5, 'uncontrolled', 80), slip: true }])).toEqual([{ id: 'n5', kind: 'slip', alongM: 80 }]);
    expect(implicitCrossingSituations([{ node: 8, roadClass: 'arterial', slip: true, alongM: 90, lat: -33.9, lon: 151.2 }])).toEqual([{ id: 'i8', kind: 'slip', alongM: 90 }]);
    expect(implicitCrossingSituations([{ node: 8, roadClass: 'local', alongM: 90, lat: -33.9, lon: 151.2 }])[0]!.kind).toBe('implicit');
  });

  it('maps a shared stretch to a shared_path situation with its length, which by default only chimes or buzzes', async () => {
    const sits = sharedPathSituations([{ node: 3, fromM: 100, toM: 400 }]);
    expect(sits).toEqual([{ id: 's3', kind: 'shared_path', alongM: 100, lengthM: 300 }]);
    const { decideCrossingPrompt, standardSettings, INITIAL_CROSSING_STATE } = await import('../src/crossings');
    const d = decideCrossingPrompt(sits, { alongM: 95, accuracyM: 5 }, standardSettings(), INITIAL_CROSSING_STATE, 0);
    expect(d.prompt?.kinds).toEqual(['shared_path']);
    expect(d.prompt?.speech).toBeNull();
    expect(d.prompt?.chime).toBe(true);
  });
});

describe('busway crossings and no-footpath roads as situations (v86)', () => {
  it('maps a busway crossing, and the no-footpath stretch with its length', () => {
    expect(crossingSituations([c(4, 'busway', 120)])).toEqual([{ id: 'n4', kind: 'busway', alongM: 120 }]);
    expect(noFootpathSituations([{ node: 9, fromM: 50, toM: 250 }])).toEqual([{ id: 'f9', kind: 'no_footpath', alongM: 50, lengthM: 200 }]);
  });

  it('says "No footpath ahead" once, from the standard wording', async () => {
    const { decideCrossingPrompt, standardSettings, INITIAL_CROSSING_STATE } = await import('../src/crossings');
    const sits = noFootpathSituations([{ node: 9, fromM: 50, toM: 250 }]);
    const d = decideCrossingPrompt(sits, { alongM: 40, accuracyM: 5 }, standardSettings(), INITIAL_CROSSING_STATE, 0);
    expect(d.prompt?.speech).toBe('No footpath ahead. Listen for traffic behind you.');
    const again = decideCrossingPrompt(sits, { alongM: 45, accuracyM: 5 }, standardSettings(), d.state, 30);
    expect(again.prompt).toBeNull();
  });
});
