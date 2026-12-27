import { useState } from 'react';
import { DELIVERIES, MAX_AFTER_M, MAX_QUIET_GAP_SEC, MAX_LEAD_SEC, MIN_LEAD_SEC, SITUATION_LABELS, applyCrossingPrefs, standardSettings, type CrossingPrefs, type CrossingSettings, type Delivery, type SituationKind, type Strength } from '@transit/app-core/src/crossings';

const KEY = 'transit-crossing-prefs';

export function loadCrossingPrefs(): CrossingPrefs {
  try { return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as CrossingPrefs) ?? {}; } catch { return {}; }
}

export const crossingSettings = (prefs: CrossingPrefs): CrossingSettings => applyCrossingPrefs(standardSettings(), prefs);

/** Which situations are announced and what is said (spec 3.6). Takes effect when directions start. */
export function CrossingPrefsEditor(): JSX.Element {
  const [prefs, setPrefs] = useState(loadCrossingPrefs);
  const save = (next: CrossingPrefs): void => {
    setPrefs(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* kept for this visit only */ }
  };
  const shown = crossingSettings(prefs);
  const change = (kind: SituationKind, part: { enabled?: boolean; wording?: string; delivery?: Delivery[]; strength?: Strength }): void =>
    save({ ...prefs, situations: { ...prefs.situations, [kind]: { ...prefs.situations?.[kind], ...part } } });
  return (
    <details>
      <summary>Crossing prompts</summary>
      <label className="field"><span><input type="checkbox" checked={shown.enabled} onChange={(e) => save({ ...prefs, enabled: e.target.checked })} /> Warn me about crossings</span></label>
      {shown.enabled && (
        <label className="field"><span>Warn {shown.leadSec} seconds ahead</span>
          <input type="range" min={MIN_LEAD_SEC} max={MAX_LEAD_SEC} value={shown.leadSec} onChange={(e) => save({ ...prefs, leadSec: Number(e.target.value) })} />
        </label>
      )}
      {shown.enabled && (
        <>
          <label className="field"><span>At least {shown.quietGapSec} seconds between warnings</span>
            <input type="range" min={0} max={MAX_QUIET_GAP_SEC} value={shown.quietGapSec} onChange={(e) => save({ ...prefs, quietGapSec: Number(e.target.value) })} />
          </label>
          <label className="field"><span>Stay active {shown.afterM} metres past a crossing</span>
            <input type="range" min={0} max={MAX_AFTER_M} step={5} value={shown.afterM} onChange={(e) => save({ ...prefs, afterM: Number(e.target.value) })} />
          </label>
        </>
      )}
      {shown.enabled && (Object.keys(shown.situations) as SituationKind[]).map((kind) => (
        <div key={kind}>
          <label className="field"><span><input type="checkbox" checked={shown.situations[kind].enabled} onChange={(e) => change(kind, { enabled: e.target.checked })} /> {SITUATION_LABELS[kind]}</span></label>
          {shown.situations[kind].enabled && <input aria-label={`Words for ${SITUATION_LABELS[kind]}`} placeholder="Say nothing" value={shown.situations[kind].wording} onChange={(e) => change(kind, { wording: e.target.value })} />}
          {shown.situations[kind].enabled && (
            <label><input type="checkbox" checked={shown.situations[kind].strength === 'firm'} onChange={(e) => change(kind, { strength: e.target.checked ? 'firm' : 'gentle' })} /> Strong vibration </label>
          )}
          {shown.situations[kind].enabled && DELIVERIES.map((d) => (
            <label key={d}><input type="checkbox" checked={shown.situations[kind].delivery.includes(d)}
              onChange={(e) => change(kind, { delivery: e.target.checked ? [...shown.situations[kind].delivery, d] : shown.situations[kind].delivery.filter((x) => x !== d) })} /> {d === 'speech' ? 'Speak' : d === 'chime' ? 'Chime' : 'Vibrate'} </label>
          ))}
        </div>
      ))}
      <button type="button" onClick={() => save({})}>Reset to standard</button>
    </details>
  );
}
