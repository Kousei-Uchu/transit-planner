/**
 * Notes the traveller keeps about vehicles, sets, carriages, models, routes and stops (docs/vehicle-features.md 3.5 and 4.4).
 * Pure TypeScript, no storage: the web app keeps notes in IndexedDB and the phone app will choose its own store.
 * A note is only ever the traveller's own words. Nothing here writes text into a note.
 */

export const NOTES_SCHEMA = 1;
export const NOTE_SCOPES = ['carriage', 'set', 'vehicle', 'model', 'route', 'stop'] as const;
export type NoteScope = (typeof NOTE_SCOPES)[number];

export const MAX_NOTE_TEXT = 2000;
export const MAX_TAGS = 10;

export interface Note {
  id: string;
  scope: NoteScope;
  /** Normalised key for the scope (see the key helpers below). */
  key: string;
  text: string;
  tags: string[];
  /** 1 to 5, optional. */
  rating?: number;
  /** Service date (YYYY-MM-DD) the note was written from, filled in from the trip. */
  seenOn?: string;
  /** Route short name the note was written from, filled in from the trip. */
  route?: string;
  /** ISO 8601 timestamps. */
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

/** "T45", "t 45", "T-45" and " T  45 " are all "T 45". Anything that is not letters then digits is upper-cased with spaces collapsed. */
export function normaliseSetNumber(text: string): string {
  const t = text.trim().replace(/\s+/g, ' ');
  const m = /^([A-Za-z]{1,3})[\s-]*(\d{1,4})$/.exec(t);
  return m ? `${(m[1] as string).toUpperCase()} ${m[2]}` : t.toUpperCase();
}

const collapse = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase();

/** Key for one scope. Set numbers are normalised; everything else is trimmed and lower-cased (route and stop ids are kept as given, trimmed). */
export function noteKey(scope: NoteScope, raw: string): string {
  if (scope === 'set') return `set:${normaliseSetNumber(raw)}`;
  if (scope === 'route' || scope === 'stop') return raw.trim();
  return collapse(raw);
}

/** The thing a carriage note hangs off: a set number ("set:T 45") or, without one, a fleet class ("class:waratah"). */
export function carriageKey(owner: { setNumber?: string; classId?: string }, position: number): string | undefined {
  if (!Number.isInteger(position) || position < 1) return undefined;
  if (owner.setNumber && owner.setNumber.trim()) return `${noteKey('set', owner.setNumber)}/car ${position}`;
  if (owner.classId) return `class:${collapse(owner.classId)}/car ${position}`;
  return undefined;
}

/** What is known about the vehicle a trip is on. Every field is optional. */
export interface NoteContext {
  vehicleId?: string;
  /** From the feed (Metro, CBD light rail) or typed by the traveller. */
  setNumber?: string;
  /** Fleet class id when the model matched the fleet reference. */
  classId?: string;
  /** The feed's own model string, used when there is no fleet class. */
  model?: string;
  /** Realtime or timetable route id. */
  routeId?: string;
  /** Stops the trip boards, alights or runs on. */
  stopIds?: string[];
  /** Number of carriages in the consist, when there is one, so carriage notes can be offered per car. */
  carCount?: number;
}

export interface NoteTarget { scope: NoteScope; key: string; label: string }

/** Every place a note could attach for this context, most specific first (carriage, set, vehicle, model, route, stop). */
export function noteTargets(context: NoteContext): NoteTarget[] {
  const out: NoteTarget[] = [];
  for (let car = 1; car <= (context.carCount ?? 0); car += 1) {
    const key = carriageKey(context, car);
    if (key) out.push({ scope: 'carriage', key, label: `Car ${car}` });
  }
  if (context.setNumber?.trim()) out.push({ scope: 'set', key: noteKey('set', context.setNumber), label: `Set ${normaliseSetNumber(context.setNumber)}` });
  if (context.vehicleId?.trim()) out.push({ scope: 'vehicle', key: noteKey('vehicle', context.vehicleId), label: `Vehicle ${context.vehicleId.trim()}` });
  const modelText = context.classId ?? context.model;
  if (modelText?.trim()) out.push({ scope: 'model', key: noteKey('model', modelText), label: `Model ${modelText.trim()}` });
  if (context.routeId?.trim()) out.push({ scope: 'route', key: noteKey('route', context.routeId), label: `Route ${context.routeId.trim()}` });
  for (const stop of new Set(context.stopIds ?? [])) if (stop.trim()) out.push({ scope: 'stop', key: noteKey('stop', stop), label: `Stop ${stop.trim()}` });
  return out;
}

/** Notes that apply to this context, most specific scope first, newest first inside a scope. Stop and route notes are kept apart from vehicle notes. */
export function matchNotes(notes: readonly Note[], context: NoteContext): Note[] {
  const wanted = new Set(noteTargets(context).map((t) => `${t.scope}\u0000${t.key}`));
  return notes
    .filter((n) => wanted.has(`${n.scope}\u0000${n.key}`))
    .sort((a, b) => NOTE_SCOPES.indexOf(a.scope) - NOTE_SCOPES.indexOf(b.scope) || b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
}

// ---------------------------------------------------------------------------
// Creating and editing
// ---------------------------------------------------------------------------

export interface NoteInput {
  scope: NoteScope;
  key: string;
  text: string;
  tags?: string[];
  rating?: number;
  seenOn?: string;
  route?: string;
}

export type NoteResult = { ok: true; note: Note } | { ok: false; error: string };

export function cleanTags(tags: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  for (const tag of tags ?? []) {
    const t = collapse(tag).replace(/^#/, '');
    if (t) seen.add(t.slice(0, 30));
  }
  return [...seen].slice(0, MAX_TAGS);
}

function problem(input: Pick<NoteInput, 'scope' | 'key' | 'text' | 'rating' | 'seenOn'>): string | undefined {
  if (!NOTE_SCOPES.includes(input.scope)) return 'Unknown note scope.';
  if (!input.key.trim()) return 'A note needs something to attach to.';
  if (!input.text.trim()) return 'Write something in the note first.';
  if (input.text.length > MAX_NOTE_TEXT) return `Notes can be up to ${MAX_NOTE_TEXT} characters.`;
  if (input.rating !== undefined && !(Number.isInteger(input.rating) && input.rating >= 1 && input.rating <= 5)) return 'A rating is a whole number from 1 to 5.';
  if (input.seenOn !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(input.seenOn)) return 'The "seen on" date must look like 2026-12-07.';
  return undefined;
}

/** Makes a note. The caller supplies the id and the time so this stays pure. */
export function createNote(input: NoteInput, id: string, nowIso: string): NoteResult {
  const error = problem(input);
  if (error) return { ok: false, error };
  const note: Note = {
    id, scope: input.scope, key: input.key.trim(), text: input.text.trim(), tags: cleanTags(input.tags),
    ...(input.rating !== undefined ? { rating: input.rating } : {}),
    ...(input.seenOn ? { seenOn: input.seenOn } : {}),
    ...(input.route?.trim() ? { route: input.route.trim() } : {}),
    createdAt: nowIso, updatedAt: nowIso,
  };
  return { ok: true, note };
}

/** Changes the words, tags or rating of a note. Scope, key and creation time stay. Pass `rating: null` to clear it. */
export function editNote(note: Note, change: { text?: string; tags?: string[]; rating?: number | null }, nowIso: string): NoteResult {
  const text = change.text ?? note.text;
  const rating = change.rating === null ? undefined : (change.rating ?? note.rating);
  const error = problem({ scope: note.scope, key: note.key, text, rating, seenOn: note.seenOn });
  if (error) return { ok: false, error };
  const { rating: _old, ...rest } = note;
  return { ok: true, note: { ...rest, text: text.trim(), tags: change.tags ? cleanTags(change.tags) : note.tags, ...(rating !== undefined ? { rating } : {}), updatedAt: nowIso } };
}

/** Case-insensitive search over text, tags, key and route. */
export function searchNotes(notes: readonly Note[], query: string): Note[] {
  const words = collapse(query).split(' ').filter(Boolean);
  if (words.length === 0) return [...notes];
  return notes.filter((n) => {
    const hay = collapse(`${n.text} ${n.tags.join(' ')} ${n.key} ${n.route ?? ''} ${n.scope}`);
    return words.every((w) => hay.includes(w));
  });
}

// ---------------------------------------------------------------------------
// Export and import (one JSON file, the only way to move notes between devices)
// ---------------------------------------------------------------------------

export function exportNotes(notes: readonly Note[], nowIso: string): string {
  return JSON.stringify({ schema: NOTES_SCHEMA, exportedAt: nowIso, notes }, null, 2);
}

export interface ImportResult {
  /** The merged list to store. */
  notes: Note[];
  added: number;
  updated: number;
  /** Same id and not newer than the note already kept. */
  unchanged: number;
  /** Entries that were not valid notes. */
  skipped: number;
  /** Set when the file is not a notes export at all; `notes` is then the existing list untouched. */
  error?: string;
}

function asNote(value: unknown): Note | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || !v.id || typeof v.scope !== 'string' || typeof v.key !== 'string' || typeof v.text !== 'string') return undefined;
  if (typeof v.createdAt !== 'string' || typeof v.updatedAt !== 'string') return undefined;
  const tags = Array.isArray(v.tags) ? v.tags.filter((t): t is string => typeof t === 'string') : [];
  const input: NoteInput = {
    scope: v.scope as NoteScope, key: v.key, text: v.text, tags,
    ...(typeof v.rating === 'number' ? { rating: v.rating } : {}),
    ...(typeof v.seenOn === 'string' ? { seenOn: v.seenOn } : {}),
    ...(typeof v.route === 'string' ? { route: v.route } : {}),
  };
  const made = createNote(input, v.id, v.createdAt);
  return made.ok ? { ...made.note, createdAt: v.createdAt, updatedAt: v.updatedAt } : undefined;
}

/** Merges an exported file into the notes already held: same id keeps the newer `updatedAt`. Never deletes. */
export function importNotes(json: string, existing: readonly Note[]): ImportResult {
  let parsed: unknown;
  try { parsed = JSON.parse(json); } catch { return { notes: [...existing], added: 0, updated: 0, unchanged: 0, skipped: 0, error: 'That file is not valid JSON.' }; }
  const file = parsed as { schema?: unknown; notes?: unknown };
  if (typeof parsed !== 'object' || parsed === null || !Array.isArray(file.notes)) return { notes: [...existing], added: 0, updated: 0, unchanged: 0, skipped: 0, error: 'That file is not a notes export.' };
  if (file.schema !== NOTES_SCHEMA) return { notes: [...existing], added: 0, updated: 0, unchanged: 0, skipped: 0, error: `Notes file version ${String(file.schema)} is not supported (this app reads version ${NOTES_SCHEMA}).` };
  const byId = new Map(existing.map((n) => [n.id, n]));
  let added = 0, updated = 0, unchanged = 0, skipped = 0;
  for (const entry of file.notes) {
    const note = asNote(entry);
    if (!note) { skipped += 1; continue; }
    const have = byId.get(note.id);
    if (!have) { byId.set(note.id, note); added += 1; }
    else if (note.updatedAt > have.updatedAt) { byId.set(note.id, note); updated += 1; }
    else unchanged += 1;
  }
  return { notes: [...byId.values()], added, updated, unchanged, skipped };
}

// ---------------------------------------------------------------------------
// Storage seam
// ---------------------------------------------------------------------------

/** What the app needs from a store. The web app implements it with IndexedDB; tests use `memoryNotesStore`. */
export interface NotesStore {
  list(): Promise<Note[]>;
  put(note: Note): Promise<void>;
  remove(id: string): Promise<void>;
}

export function memoryNotesStore(initial: readonly Note[] = []): NotesStore {
  const map = new Map(initial.map((n) => [n.id, n]));
  return {
    list: async () => [...map.values()],
    put: async (note) => { map.set(note.id, note); },
    remove: async (id) => { map.delete(id); },
  };
}
