import { describe, expect, it } from 'vitest';
import {
  INITIAL_CROSSING_STATE, claimsSafety, decideCrossingPrompt, presetSettings, standardSettings,
  type CrossingSituation, type CrossingState,
} from '../src/crossings';

const good = { accuracyM: 5, speedMps: 1.25 };
const zebra: CrossingSituation = { id: 'a', kind: 'zebra', alongM: 200 };

describe('decideCrossingPrompt', () => {
  it('stays silent far from a crossing, then prompts once about 6 seconds (never under 15 m) before it', () => {
    const st = standardSettings();
    expect(decideCrossingPrompt([zebra], { alongM: 150, ...good }, st, INITIAL_CROSSING_STATE, 0).prompt).toBeNull();
    // Lead is max(15 m, 6 s x 1.25 m/s = 7.5 m) = 15 m.
    expect(decideCrossingPrompt([zebra], { alongM: 184, ...good }, st, INITIAL_CROSSING_STATE, 0).prompt).toBeNull();
    const d = decideCrossingPrompt([zebra], { alongM: 186, ...good }, st, INITIAL_CROSSING_STATE, 10);
    expect(d.prompt?.speech).toBe('Crossing ahead. Listen for traffic.');
    expect(d.prompt?.strength).toBe('firm');
    expect(d.prompt?.haptic).toBe(true);
    expect(d.zone).toBe(true);
    // Said once only.
    const again = decideCrossingPrompt([zebra], { alongM: 195, ...good }, st, d.state, 30);
    expect(again.prompt).toBeNull();
    expect(again.zone).toBe(true);
  });

  it('uses a longer lead for a fast walker', () => {
    const st = standardSettings();
    // 6 s at 3 m/s is 18 m.
    expect(decideCrossingPrompt([zebra], { alongM: 183, accuracyM: 5, speedMps: 3 }, st, INITIAL_CROSSING_STATE, 0).prompt).not.toBeNull();
    expect(decideCrossingPrompt([zebra], { alongM: 183, accuracyM: 5, speedMps: 1.25 }, st, INITIAL_CROSSING_STATE, 0).prompt).toBeNull();
  });

  it('fires early, not late, when accuracy is poor, unknown or the fix is stale', () => {
    const st = standardSettings();
    const at = 160; // 40 m before
    expect(decideCrossingPrompt([zebra], { alongM: at, accuracyM: 5 }, st, INITIAL_CROSSING_STATE, 0).prompt).toBeNull();
    expect(decideCrossingPrompt([zebra], { alongM: at, accuracyM: 40 }, st, INITIAL_CROSSING_STATE, 0).prompt).not.toBeNull();
    expect(decideCrossingPrompt([zebra], { alongM: at }, st, INITIAL_CROSSING_STATE, 0).prompt).not.toBeNull();
    expect(decideCrossingPrompt([zebra], { alongM: at, accuracyM: 5, stale: true }, st, INITIAL_CROSSING_STATE, 0).prompt).not.toBeNull();
  });

  it('does not prompt for a crossing already passed, and ends the zone after the far side', () => {
    const st = standardSettings();
    expect(decideCrossingPrompt([zebra], { alongM: 230, ...good }, st, INITIAL_CROSSING_STATE, 0).prompt).toBeNull();
    const fired: CrossingState = { fired: ['a'], lastPromptSec: 0 };
    expect(decideCrossingPrompt([zebra], { alongM: 215, ...good }, st, fired, 20).zone).toBe(true); // 200 + 10 + 10 = 220
    expect(decideCrossingPrompt([zebra], { alongM: 225, ...good }, st, fired, 20).zone).toBe(false);
  });

  it('holds a prompt during the quiet gap and delivers it when the gap ends', () => {
    const st = standardSettings();
    const second: CrossingSituation = { id: 'b', kind: 'uncontrolled', alongM: 260 };
    const first = decideCrossingPrompt([zebra, second], { alongM: 190, ...good }, st, INITIAL_CROSSING_STATE, 100);
    expect(first.prompt?.ids).toEqual(['a']);
    const held = decideCrossingPrompt([zebra, second], { alongM: 250, ...good }, st, first.state, 103);
    expect(held.prompt).toBeNull();
    const later = decideCrossingPrompt([zebra, second], { alongM: 252, ...good }, st, first.state, 109);
    expect(later.prompt?.ids).toEqual(['b']);
  });

  it('combines nearby situations into one prompt with the strongest strength', () => {
    const st = standardSettings();
    const lights: CrossingSituation = { id: 'l', kind: 'signals', alongM: 200 };
    const slip: CrossingSituation = { id: 's', kind: 'slip', alongM: 212 };
    const d = decideCrossingPrompt([lights, slip], { alongM: 190, ...good }, st, INITIAL_CROSSING_STATE, 0);
    expect(d.prompt?.ids.sort()).toEqual(['l', 's']);
    expect(d.prompt?.strength).toBe('firm');
    expect(d.prompt?.speech).toBe('Crossing ahead. Listen for traffic.');
  });

  it('signalised crossings count by default, gently, and can be switched off', () => {
    const lights: CrossingSituation = { id: 'l', kind: 'signals', alongM: 200 };
    const d = decideCrossingPrompt([lights], { alongM: 190, ...good }, standardSettings(), INITIAL_CROSSING_STATE, 0);
    expect(d.prompt?.strength).toBe('gentle');
    expect(d.prompt?.speech).toBe('Crossing ahead.');
    const off = standardSettings();
    off.situations.signals.enabled = false;
    expect(decideCrossingPrompt([lights], { alongM: 190, ...good }, off, INITIAL_CROSSING_STATE, 0).prompt).toBeNull();
  });

  it('master switch off means nothing at all', () => {
    const st = standardSettings();
    st.enabled = false;
    const d = decideCrossingPrompt([zebra], { alongM: 195, ...good }, st, INITIAL_CROSSING_STATE, 0);
    expect(d).toEqual({ prompt: null, zone: false, state: INITIAL_CROSSING_STATE });
  });

  it('never prompts for bridges, tunnels and subways', () => {
    const sub: CrossingSituation = { id: 'x', kind: 'uncontrolled', alongM: 200, gradeSeparated: true };
    expect(decideCrossingPrompt([sub], { alongM: 195, ...good }, standardSettings(), INITIAL_CROSSING_STATE, 0).prompt).toBeNull();
  });

  it('driveways are off by default', () => {
    const dw: CrossingSituation = { id: 'd', kind: 'driveway', alongM: 200 };
    expect(decideCrossingPrompt([dw], { alongM: 195, ...good }, standardSettings(), INITIAL_CROSSING_STATE, 0).prompt).toBeNull();
  });

  it('empty wording says nothing but a chime or haptic still fires', () => {
    const shared: CrossingSituation = { id: 'p', kind: 'shared_path', alongM: 200, lengthM: 100 };
    const d = decideCrossingPrompt([shared], { alongM: 190, ...good }, standardSettings(), INITIAL_CROSSING_STATE, 0);
    expect(d.prompt?.speech).toBeNull();
    expect(d.prompt?.chime).toBe(true);
    expect(d.prompt?.haptic).toBe(true);
  });

  it('rail has its own wording, and the road name can be used', () => {
    const rail: CrossingSituation = { id: 'r', kind: 'rail', alongM: 200 };
    expect(decideCrossingPrompt([rail], { alongM: 190, ...good }, standardSettings(), INITIAL_CROSSING_STATE, 0).prompt?.speech)
      .toBe('Rail crossing ahead. Listen for trains.');
    const st = standardSettings();
    st.situations.zebra.wording = 'Crossing {road} ahead.';
    const named: CrossingSituation = { ...zebra, road: 'George Street' };
    expect(decideCrossingPrompt([named], { alongM: 190, ...good }, st, INITIAL_CROSSING_STATE, 0).prompt?.speech)
      .toBe('Crossing George Street ahead.');
  });

  it('refuses wording that says a crossing is safe', () => {
    const st = standardSettings();
    st.situations.zebra.wording = 'Safe to cross ahead.';
    const d = decideCrossingPrompt([zebra], { alongM: 190, ...good }, st, INITIAL_CROSSING_STATE, 0);
    expect(d.prompt?.speech).toBeNull();
    expect(d.prompt?.haptic).toBe(true);
    expect(claimsSafety('The road is clear')).toBe(true);
    expect(claimsSafety('Crossing ahead. Listen for traffic.')).toBe(false);
  });

  it('no default or preset wording claims safety', () => {
    for (const st of [presetSettings('standard'), presetSettings('quiet'), presetSettings('cautious')]) {
      for (const v of Object.values(st.situations)) expect(claimsSafety(v.wording)).toBe(false);
    }
  });

  it('presets: quiet is haptic only, cautious turns everything on with a longer lead', () => {
    const q = presetSettings('quiet');
    for (const v of Object.values(q.situations)) expect(v.delivery).toEqual(['haptic']);
    const c = presetSettings('cautious');
    expect(c.situations.driveway.enabled).toBe(true);
    expect(c.leadSec).toBeGreaterThan(standardSettings().leadSec);
    const dw: CrossingSituation = { id: 'd', kind: 'driveway', alongM: 200 };
    expect(decideCrossingPrompt([dw], { alongM: 190, ...good }, c, INITIAL_CROSSING_STATE, 0).prompt?.speech)
      .toBe('Driveway ahead. Listen for cars.');
  });

  it('haptics can be turned off globally', () => {
    const st = standardSettings();
    st.haptics = false;
    expect(decideCrossingPrompt([zebra], { alongM: 190, ...good }, st, INITIAL_CROSSING_STATE, 0).prompt?.haptic).toBe(false);
  });
});
