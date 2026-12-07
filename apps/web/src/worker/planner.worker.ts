import { TransitEngine, decodeTimetable, type Journey, type JourneyQuery, type Timetable } from '@transit/engine';
import { modeBit } from '@transit/app-core';
import { buildGroups, type PlaceGroup } from '@transit/app-core';

export type WorkerIn = { type: 'plan'; id: number; query: JourneyQuery };
export type WorkerOut =
  | { type: 'ready'; groups: PlaceGroup[]; generatedAt: string; loadMs: number }
  | { type: 'journeys'; id: number; date: string; journeys: Journey[]; ms: number }
  | { type: 'error'; id?: number; message: string };

const ctx = self as unknown as Worker;
const post = (message: WorkerOut): void => ctx.postMessage(message);
let engine: TransitEngine | undefined;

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
  const timetable = (await loadBinary()) ?? (await loadJson());
  engine = new TransitEngine(timetable);
  const stopModes = new Uint8Array(timetable.stops.length);
  for (const pattern of timetable.patterns) {
    const bit = modeBit(timetable.routes[pattern.routeIndex]?.mode ?? 'other');
    for (const stop of pattern.stops) stopModes[stop] |= bit;
  }
  post({ type: 'ready', groups: buildGroups(timetable.stops, stopModes), generatedAt: timetable.generatedAt, loadMs: Math.round(performance.now() - started) });
}

ctx.onmessage = (event: MessageEvent<WorkerIn>) => {
  const { id, query } = event.data;
  if (!engine) return post({ type: 'error', id, message: 'Timetable is still loading.' });
  try {
    const started = performance.now();
    post({ type: 'journeys', id, date: query.date, journeys: engine.plan(query), ms: Math.round(performance.now() - started) });
  } catch (error) {
    post({ type: 'error', id, message: error instanceof Error ? error.message : String(error) });
  }
};

init().catch((error: unknown) => post({ type: 'error', message: error instanceof Error ? error.message : String(error) }));
