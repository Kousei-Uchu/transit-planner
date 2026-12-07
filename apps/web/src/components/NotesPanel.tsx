import { useMemo, useRef, useState } from 'react';
import { exportNotes, importNotes, searchNotes, type Note } from '@transit/app-core';
import { NoteList } from './NoteList';

interface Props {
  notes: Note[];
  onSave: (note: Note) => void;
  onDelete: (id: string) => void;
  /** Replace the stored notes with this merged list (import). */
  onImported: (merged: Note[], changed: Note[]) => void;
}

/** All notes: search, export to one JSON file, import from one. Notes never leave this device unless the traveller exports them. */
export function NotesPanel({ notes, onSave, onDelete, onImported }: Props) {
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const found = useMemo(() => searchNotes(notes, query).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [notes, query]);

  const doExport = (): void => {
    const blob = new Blob([exportNotes(notes, new Date().toISOString())], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `transit-notes-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setMessage(`Exported ${notes.length} note${notes.length === 1 ? '' : 's'}.`);
  };

  const doImport = async (f: File | undefined): Promise<void> => {
    if (!f) return;
    const result = importNotes(await f.text(), notes);
    if (file.current) file.current.value = '';
    if (result.error) return setMessage(result.error);
    const before = new Map(notes.map((n) => [n.id, n.updatedAt]));
    onImported(result.notes, result.notes.filter((n) => before.get(n.id) !== n.updatedAt));
    setMessage(`Imported: ${result.added} added, ${result.updated} updated, ${result.unchanged} already here${result.skipped ? `, ${result.skipped} skipped (not valid notes)` : ''}.`);
  };

  return (
    <details className="notespanel">
      <summary>My notes ({notes.length})</summary>
      <label className="field"><span>Search notes</span><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="text, tag, set, route" /></label>
      <span className="row">
        <button type="button" onClick={doExport} disabled={notes.length === 0}>Export</button>
        <button type="button" onClick={() => file.current?.click()}>Import</button>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => void doImport(e.target.files?.[0])} />
      </span>
      {message && <p className="status" aria-live="polite">{message}</p>}
      <p className="status">Notes are kept in this browser only. Export is the only backup.</p>
      {found.length === 0 ? <p className="status">{notes.length === 0 ? 'No notes yet. Add one from a vehicle on a journey.' : 'No notes match.'}</p> : <NoteList notes={found} onSave={onSave} onDelete={onDelete} showKey />}
    </details>
  );
}
