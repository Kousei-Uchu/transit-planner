import { decodeTimetable, type Timetable } from '@transit/engine';

/** The compact binary timetable when the server has one. A dev server may answer a missing file with index.html, which decode rejects. */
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

/** Loads the compiled timetable (binary if present, else JSON), the same way the planner worker does. */
export async function loadTimetable(): Promise<Timetable> {
  return (await loadBinary()) ?? (await loadJson());
}
