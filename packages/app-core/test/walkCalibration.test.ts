import { describe, expect, it } from 'vitest';
import { emptyCalibration, type CalibrationState } from '@transit/engine';
import { learnFromWalk, loadCalibration, loadCalibrationChecked, resetCalibration, type CalibrationStore } from '../src/walkCalibration';

function memory(initial?: unknown, failWrites = false): CalibrationStore & { value: unknown; writes: number } {
  const s = {
    value: initial, writes: 0,
    async read() { return s.value; },
    async write(v: CalibrationState) { if (failWrites) throw new Error('disk full'); s.value = JSON.parse(JSON.stringify(v)); s.writes++; },
  };
  return s;
}
const good = { observation: { straightM: 700, plannedSec: 600, actualSec: 720 } };

describe('walkCalibration', () => {
  it('loads an empty log when nothing, rubbish or a failing store is found', async () => {
    expect(await loadCalibration(memory())).toEqual(emptyCalibration());
    expect(await loadCalibration(memory({ version: 9 }))).toEqual(emptyCalibration());
    const broken: CalibrationStore = { read: async () => { throw new Error('nope'); }, write: async () => {} };
    expect(await loadCalibration(broken)).toEqual(emptyCalibration());
  });

  it('learns a clean walk, saves it, and loads it back', async () => {
    const store = memory();
    const r = await learnFromWalk(store, await loadCalibration(store), good);
    expect(r.learned).toBe(true);
    expect(r.state.logRatios).toHaveLength(1);
    expect(await loadCalibration(store)).toEqual(r.state);
  });

  it('leaves the log and the store alone for an unclean or rejected walk, and says why', async () => {
    const store = memory();
    const s0 = emptyCalibration();
    const lost = await learnFromWalk(store, s0, { reason: 'Position was lost.' });
    expect(lost).toEqual({ state: s0, learned: false, reason: 'Position was lost.' });
    const odd = await learnFromWalk(store, s0, { observation: { straightM: 700, plannedSec: 600, actualSec: 3000 } });
    expect(odd.learned).toBe(false);
    expect(odd.reason).toContain('interrupted');
    expect(store.writes).toBe(0);
  });

  it('keeps the walk in memory but reports it when saving fails', async () => {
    const r = await learnFromWalk(memory(undefined, true), emptyCalibration(), good);
    expect(r.learned).toBe(false);
    expect(r.state.logRatios).toHaveLength(1);
    expect(r.reason).toContain('could not be saved');
  });

  it('resets to an empty saved log', async () => {
    const store = memory();
    await learnFromWalk(store, emptyCalibration(), good);
    expect(await resetCalibration(store)).toEqual(emptyCalibration());
    expect(await loadCalibration(store)).toEqual(emptyCalibration());
  });
});

describe('a log is only valid for the walking model it was made with (v75)', () => {
  const withWalks = (modelId?: string): CalibrationState => ({ version: 1, logRatios: [0.1, 0.2], ...(modelId ? { modelId } : {}) });

  it('keeps a log made with the same model, or with none when none is in use', async () => {
    expect(await loadCalibrationChecked(memory(withWalks('m-1')), 'm-1')).toEqual({ state: withWalks('m-1'), cleared: false });
    expect(await loadCalibrationChecked(memory(withWalks()), undefined)).toEqual({ state: withWalks(), cleared: false });
  });

  it('clears and saves an empty log when the model changed, and says so', async () => {
    const store = memory(withWalks('m-1'));
    const r = await loadCalibrationChecked(store, 'm-2');
    expect(r).toEqual({ state: emptyCalibration('m-2'), cleared: true });
    expect(store.value).toEqual(emptyCalibration('m-2'));
    expect((await loadCalibrationChecked(store, 'm-2')).cleared).toBe(false);
  });

  it('clears a log made with no model when a model arrives, and the other way round', async () => {
    expect((await loadCalibrationChecked(memory(withWalks()), 'm-1')).cleared).toBe(true);
    expect((await loadCalibrationChecked(memory(withWalks('m-1')), undefined)).cleared).toBe(true);
  });

  it('does not report clearing an empty log, and still uses the new model id', async () => {
    const r = await loadCalibrationChecked(memory({ version: 1, logRatios: [] }), 'm-1');
    expect(r).toEqual({ state: emptyCalibration('m-1'), cleared: false });
    expect(await loadCalibration(memory(), 'm-1')).toEqual(emptyCalibration('m-1'));
  });

  it('uses the empty log even when it cannot be saved', async () => {
    const r = await loadCalibrationChecked(memory(withWalks('m-1'), true), 'm-2');
    expect(r).toEqual({ state: emptyCalibration('m-2'), cleared: true });
  });

  it('keeps the model id when learning a walk and when resetting', async () => {
    const store = memory();
    const r = await learnFromWalk(store, emptyCalibration('m-1'), good);
    expect(r.state.modelId).toBe('m-1');
    expect(await resetCalibration(store, 'm-1')).toEqual(emptyCalibration('m-1'));
  });
});
