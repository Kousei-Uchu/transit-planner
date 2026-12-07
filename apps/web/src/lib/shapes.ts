/** Route shapes written by the compiler next to the timetable (timetable.shapes.json). Optional: without it lines run stop to stop. */
let cached: Promise<Record<string, string> | null> | undefined;

export function loadShapes(): Promise<Record<string, string> | null> {
  cached ??= fetch('/timetable.shapes.json')
    .then((r) => (r.ok ? (r.json() as Promise<{ shapes?: Record<string, string> }>) : null))
    .then((j) => j?.shapes ?? null)
    .catch(() => null);
  return cached;
}
