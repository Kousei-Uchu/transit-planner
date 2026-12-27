import {
  addObservation, calibrationMatchesModel, emptyCalibration, parseCalibration, type CalibrationOptions, type CalibrationState,
} from '@transit/engine';
import type { WatchOutcome } from './walkRecorder';

/**
 * Keeps the personal walking log between sessions (docs/walking-prediction.md section 3). Pure TypeScript with a storage
 * seam, like `notes.ts`: the web app can back it with IndexedDB or localStorage, the phone app with its own store.
 * The log never leaves the device from here; nothing in this file sends anything anywhere.
 */
export interface CalibrationStore {
  /** The stored value, or undefined when nothing was saved. May be anything: it is checked on the way in. */
  read(): Promise<unknown>;
  write(value: CalibrationState): Promise<void>;
}

export interface LoadedCalibration {
  state: CalibrationState;
  /** True when a saved log with walks in it was thrown away because it was made against a different walking model. */
  cleared: boolean;
}

/**
 * The saved log for the walking model now in use (`modelId`, from `walkModelId`; undefined when there is none).
 * Empty when nothing usable is stored (missing, corrupt or from a version this code does not know). A log made against a
 * different model is not valid for this one (docs/walking-prediction.md section 4), so it is cleared, the empty log is
 * saved, and `cleared` says so, so the screen can tell the person. A failed save does not stop the empty log being used.
 */
export async function loadCalibrationChecked(store: CalibrationStore, modelId?: string): Promise<LoadedCalibration> {
  let saved: CalibrationState | undefined;
  try {
    saved = parseCalibration(await store.read());
  } catch {
    return { state: emptyCalibration(modelId), cleared: false };
  }
  if (!saved) return { state: emptyCalibration(modelId), cleared: false };
  if (calibrationMatchesModel(saved, modelId)) return { state: saved, cleared: false };
  const empty = emptyCalibration(modelId);
  if (saved.logRatios.length === 0) return { state: empty, cleared: false };
  try { await store.write(empty); } catch { /* the empty log is still what is used this session */ }
  return { state: empty, cleared: true };
}

/** The saved log, or an empty one. See `loadCalibrationChecked` for what happens when the walking model has changed. */
export async function loadCalibration(store: CalibrationStore, modelId?: string): Promise<CalibrationState> {
  return (await loadCalibrationChecked(store, modelId)).state;
}

export interface LearnResult {
  state: CalibrationState;
  /** True when the log changed and was saved. */
  learned: boolean;
  /** Plain-language reason nothing was learned, when there is one. */
  reason?: string;
}

/**
 * Applies the end of a watched walk: a clean observation goes into the log and the log is saved; anything else leaves
 * the log alone and says why. A failed save does not lose the walk from the returned state, and says so.
 */
export async function learnFromWalk(
  store: CalibrationStore, state: CalibrationState, outcome: WatchOutcome, options: CalibrationOptions = {},
): Promise<LearnResult> {
  if (!outcome.observation) return { state, learned: false, reason: outcome.reason ?? 'The walk was not timed.' };
  const added = addObservation(state, outcome.observation, options);
  if (!added.accepted) return { state, learned: false, reason: added.reason };
  try {
    await store.write(added.state);
  } catch {
    return { state: added.state, learned: false, reason: 'The walk was learned for now but could not be saved on this device.' };
  }
  return { state: added.state, learned: true };
}

/** Forgets everything learned and saves the empty log. */
export async function resetCalibration(store: CalibrationStore, modelId?: string): Promise<CalibrationState> {
  const empty = emptyCalibration(modelId);
  await store.write(empty);
  return empty;
}
