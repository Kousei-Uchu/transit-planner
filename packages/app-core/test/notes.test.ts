import { describe, expect, it } from 'vitest';
import {
  carriageKey, cleanTags, createNote, editNote, exportNotes, importNotes, matchNotes, memoryNotesStore, noteKey, noteTargets, normaliseSetNumber,
  searchNotes, type Note, type NoteInput,
} from '../src/notes';

const T0 = '2026-12-07T01:00:00.000Z';
const T1 = '2026-12-07T02:00:00.000Z';
const make = (id: string, input: NoteInput, at = T0): Note => {
  const r = createNote(input, id, at);
  if (!r.ok) throw new Error(r.error);
  return r.note;
};

describe('keys', () => {
  it('treats T45, t 45 and T-45 as the same set', () => {
    for (const s of ['T45', 't 45', ' T  45 ', 'T-45']) expect(normaliseSetNumber(s)).toBe('T 45');
    expect(normaliseSetNumber('A12')).toBe('A 12');
    expect(normaliseSetNumber('RS012')).toBe('RS 012');
    expect(noteKey('set', 't45')).toBe('set:T 45');
  });
  it('keeps odd text readable instead of failing', () => {
    expect(normaliseSetNumber(' x-ray  ')).toBe('X-RAY');
  });
  it('lower-cases models and vehicles, keeps stop and route ids as given', () => {
    expect(noteKey('model', '  Alstom  Metropolis ')).toBe('alstom metropolis');
    expect(noteKey('vehicle', 'Fleet 1234')).toBe('fleet 1234');
    expect(noteKey('stop', ' 200060 ')).toBe('200060');
    expect(noteKey('route', 'T1')).toBe('T1');
  });
  it('builds carriage keys from a set number, or from the class when there is no set number', () => {
    expect(carriageKey({ setNumber: 't45' }, 4)).toBe('set:T 45/car 4');
    expect(carriageKey({ classId: 'Waratah' }, 4)).toBe('class:waratah/car 4');
    expect(carriageKey({ setNumber: ' ', classId: 'waratah' }, 2)).toBe('class:waratah/car 2');
    expect(carriageKey({}, 1)).toBeUndefined();
    expect(carriageKey({ setNumber: 'T45' }, 0)).toBeUndefined();
  });
});

describe('noteTargets and matchNotes', () => {
  const context = { vehicleId: 'RS012', setNumber: 'RS012', classId: 'metro-metropolis', routeId: 'M1', stopIds: ['200060', '200060', '207210'], carCount: 2 };
  it('lists targets most specific first, without duplicate stops', () => {
    expect(noteTargets(context).map((t) => t.scope)).toEqual(['carriage', 'carriage', 'set', 'vehicle', 'model', 'route', 'stop', 'stop']);
  });
  it('returns only notes whose scope and key apply, ordered by scope then newest', () => {
    const notes = [
      make('route', { scope: 'route', key: 'M1', text: 'slow after 17:00' }, T0),
      make('car', { scope: 'carriage', key: 'set:RS 012/car 2', text: 'loose seat' }, T0),
      make('set-old', { scope: 'set', key: 'set:RS 012', text: 'air con weak' }, T0),
      make('set-new', { scope: 'set', key: 'set:RS 012', text: 'air con fixed' }, T1),
      make('other-set', { scope: 'set', key: 'set:RS 013', text: 'not this one' }),
      make('stop', { scope: 'stop', key: '207210', text: 'lift is far from the front' }),
    ];
    expect(matchNotes(notes, context).map((n) => n.id)).toEqual(['car', 'set-new', 'set-old', 'route', 'stop']);
  });
  it('never copies a vehicle note to a stop or route, nor the reverse', () => {
    const vehicleNote = make('v', { scope: 'vehicle', key: noteKey('vehicle', '1234'), text: 'driver announces every stop' });
    expect(matchNotes([vehicleNote], { routeId: '1234', stopIds: ['1234'] })).toEqual([]);
    const routeNote = make('r', { scope: 'route', key: '1234', text: 'x' });
    expect(matchNotes([routeNote], { vehicleId: '1234' })).toEqual([]);
  });
  it('carriage notes with no set number attach through the class', () => {
    const n = make('c', { scope: 'carriage', key: 'class:waratah/car 4', text: 'avoid car 4' });
    expect(matchNotes([n], { classId: 'waratah', carCount: 8 }).map((x) => x.id)).toEqual(['c']);
    expect(matchNotes([n], { carCount: 8 })).toEqual([]); // nothing to key on
  });
});

describe('createNote and editNote', () => {
  it('trims, cleans tags and keeps only the optional fields given', () => {
    const r = createNote({ scope: 'set', key: 'set:T 45', text: '  hello ', tags: ['#Quiet', 'quiet', ' Aircon '], rating: 4, seenOn: '2026-12-07', route: ' T1 ' }, 'a', T0);
    expect(r).toEqual({ ok: true, note: { id: 'a', scope: 'set', key: 'set:T 45', text: 'hello', tags: ['quiet', 'aircon'], rating: 4, seenOn: '2026-12-07', route: 'T1', createdAt: T0, updatedAt: T0 } });
  });
  it('refuses empty text, bad ratings, bad dates and no target', () => {
    const base = { scope: 'set' as const, key: 'k', text: 'x' };
    expect(createNote({ ...base, text: '   ' }, 'a', T0).ok).toBe(false);
    expect(createNote({ ...base, rating: 0 }, 'a', T0).ok).toBe(false);
    expect(createNote({ ...base, rating: 3.5 }, 'a', T0).ok).toBe(false);
    expect(createNote({ ...base, seenOn: '7/12/2026' }, 'a', T0).ok).toBe(false);
    expect(createNote({ ...base, key: ' ' }, 'a', T0).ok).toBe(false);
    expect(createNote({ ...base, text: 'x'.repeat(2001) }, 'a', T0).ok).toBe(false);
    expect(createNote({ ...base, scope: 'nope' as never }, 'a', T0).ok).toBe(false);
  });
  it('caps tags', () => {
    expect(cleanTags(Array.from({ length: 20 }, (_, i) => `t${i}`))).toHaveLength(10);
  });
  it('edits words, tags and rating, keeping scope, key and creation time', () => {
    const n = make('a', { scope: 'set', key: 'set:T 45', text: 'old', rating: 2 });
    const r = editNote(n, { text: 'new', tags: ['x'], rating: null }, T1);
    expect(r).toEqual({ ok: true, note: { id: 'a', scope: 'set', key: 'set:T 45', text: 'new', tags: ['x'], createdAt: T0, updatedAt: T1 } });
    expect(editNote(n, { text: ' ' }, T1).ok).toBe(false);
    expect(editNote(n, { rating: 9 }, T1).ok).toBe(false);
  });
});

describe('searchNotes', () => {
  const notes = [make('a', { scope: 'set', key: 'set:T 45', text: 'Air con weak', tags: ['comfort'] }), make('b', { scope: 'stop', key: '200060', text: 'lift is far', route: 'T1' })];
  it('matches every word in text, tags, key or route, ignoring case', () => {
    expect(searchNotes(notes, 'AIR weak').map((n) => n.id)).toEqual(['a']);
    expect(searchNotes(notes, 'comfort').map((n) => n.id)).toEqual(['a']);
    expect(searchNotes(notes, '200060 t1').map((n) => n.id)).toEqual(['b']);
    expect(searchNotes(notes, 'air lift')).toEqual([]);
    expect(searchNotes(notes, '  ')).toHaveLength(2);
  });
});

describe('export and import', () => {
  const notes = [
    make('a', { scope: 'set', key: 'set:T 45', text: 'air con weak', tags: ['comfort'], rating: 2, seenOn: '2026-12-07', route: 'T1' }, T0),
    make('b', { scope: 'stop', key: '200060', text: 'lift is far from the front cars' }, T1),
  ];
  it('is lossless: export then import into an empty list gives the same notes', () => {
    const r = importNotes(exportNotes(notes, T1), []);
    expect(r.error).toBeUndefined();
    expect([...r.notes].sort((x, y) => x.id.localeCompare(y.id))).toEqual(notes);
    expect([r.added, r.updated, r.unchanged, r.skipped]).toEqual([2, 0, 0, 0]);
  });
  it('merges by id and keeps the newer copy, never deleting', () => {
    const newer = { ...notes[0]!, text: 'air con fixed', updatedAt: T1 };
    const older = { ...notes[1]!, text: 'older words', updatedAt: T0 };
    const r = importNotes(exportNotes([newer, older, make('c', { scope: 'route', key: 'T1', text: 'slow' })], T1), notes);
    expect(r.added).toBe(1);
    expect(r.updated).toBe(1);
    expect(r.unchanged).toBe(1);
    const byId = Object.fromEntries(r.notes.map((n) => [n.id, n.text]));
    expect(byId).toEqual({ a: 'air con fixed', b: 'lift is far from the front cars', c: 'slow' });
  });
  it('skips bad entries and refuses files that are not exports', () => {
    const file = JSON.stringify({ schema: 1, notes: [{ id: 'x' }, 5, null, { ...notes[0]! }] });
    expect(importNotes(file, [])).toMatchObject({ added: 1, skipped: 3 });
    expect(importNotes('not json', notes)).toMatchObject({ error: expect.any(String), notes });
    expect(importNotes('{"hello":1}', notes).error).toMatch(/not a notes export/);
    expect(importNotes(JSON.stringify({ schema: 2, notes: [] }), notes).error).toMatch(/version 2/);
  });
});

describe('memoryNotesStore', () => {
  it('puts, replaces and removes; a removed note is gone', async () => {
    const store = memoryNotesStore();
    const n = make('a', { scope: 'set', key: 'k', text: 'one' });
    await store.put(n);
    await store.put({ ...n, text: 'two' });
    expect((await store.list()).map((x) => x.text)).toEqual(['two']);
    await store.remove('a');
    expect(await store.list()).toEqual([]);
  });
});
