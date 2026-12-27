import {
  TransitEngine, decodeTimetable, planMultiStop, personalisedWalking,
  type CalibrationSummary, type Journey, type JourneyQuery, type MultiStopRequest, type MultiStopResult, type Timetable, planOptions,
} from '@transit/engine';
import { modeBit } from '@transit/app-core';
import { buildGroups, type PlaceGroup } from '@transit/app-core';

export type WorkerIn =
  /** The person's learned walking pace. The engine is rebuilt with it, so later plans use it. Earlier results are not changed. */
  | { type: 'walking'; summary: CalibrationSummary }
  | { type: 'plan'; id: number; query: JourneyQuery }
  | { type: 'multistop'; id: number; request: MultiStopRequest };
export type WorkerOut =
  | { type: 'ready'; groups: PlaceGroup[]; generatedAt: string; loadMs: number }
  | { type: 'journeys'; id: number; date: string; journeys: Journey[]; ms: number }
  | { type: 'multistop'; id: number; result: MultiStopResult; ms: number }
  | { type: 'error'; id?: number; message: string };

const ctx = self as unknown as Worker;
const post = (message: WorkerOut): void => ctx.postMessage(message);
let engine: TransitEngine | undefined;
let timetable: Timetable | undefined;
let walkingSummary: CalibrationSummary | undefined;

/** Builds the engine with the personal pace when there is one. With none, the estimators equal the engine's own defaults. */
function buildEngine(): void {
  if (!timetable) return;
  const { walk, transferWalk } = personalisedWalking({ summary: walkingSummary });
  engine = new TransitEngine(timetable, { walkEstimator: walk, transferWalkEstimator: transferWalk });
}

/** The compact file if it exists. A dev server may answer a missing file with index.html, which decode rejects. */
async function loadBinary(): Promise<Timetable | undefined> {
  try {
    const response = await fetch('/timetable.bin');
    if (!response.ok) return undefined;
    return decodeTimetable(new Uint8Array(await response.arrayBuffer()));
  } catch {
    return undefined;
  }
}

async function loadJson(): Promise<Timetable> {
  const response = await fetch('/timetable.json');
  if (!response.ok) throw new Error(`Could not load the timetable (HTTP ${response.status}). ${await response.text()}`);
  return (await response.json()) as Timetable;
}

async function init(): Promise<void> {
  const started = performance.now();
  timetable = (await loadBinary()) ?? (await loadJson());
  buildEngine();
  const stopModes = new Uint8Array(timetable.stops.length);
  for (const pattern of timetable.patterns) {
    const bit = modeBit(timetable.routes[pattern.routeIndex]?.mode ?? 'other');
    for (const stop of pattern.stops) stopModes[stop] |= bit;
  }
  post({ type: 'ready', groups: buildGroups(timetable.stops, stopModes), generatedAt: timetable.generatedAt, loadMs: Math.round(performance.now() - started) });
}

ctx.onmessage = (event: MessageEvent<WorkerIn>) => {
  const message = event.data;
  if (message.type === 'walking') {
    walkingSummary = message.summary;
    // Before the timetable has loaded this only remembers the pace; init builds the engine with it.
    try { buildEngine(); } catch (error) { post({ type: 'error', message: error instanceof Error ? error.message : String(error) }); }
    return;
  }
  const { id } = message;
  if (!engine) return post({ type: 'error', id, message: 'Timetable is still loading.' });
  try {
    const started = performance.now();
    if (message.type === 'multistop') {
      const result = planMultiStop(engine, message.request);
      post({ type: 'multistop', id, result, ms: Math.round(performance.now() - started) });
    } else {
      const { query } = message;
      post({ type: 'journeys', id, date: query.date, journeys: planOptions(engine, query), ms: Math.round(performance.now() - started) });
    }
  } catch (error) {
    post({ type: 'error', id, message: error instanceof Error ? error.message : String(error) });
  }
};

init().catch((error: unknown) => post({ type: 'error', message: error instanceof Error ? error.message : String(error) }));
