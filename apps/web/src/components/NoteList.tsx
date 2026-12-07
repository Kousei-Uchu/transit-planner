import { useState } from 'react';
import { editNote, type Note } from '@transit/app-core';

interface Props {
  notes: Note[];
  onSave: (note: Note) => void;
  onDelete: (id: string) => void;
  /** Show the key, so notes found by search say what they are attached to. */
  showKey?: boolean;
}

const stars = (n: number): string => '★'.repeat(n) + '☆'.repeat(5 - n);

/** Notes as the traveller wrote them, with edit and delete. The app never adds words to a note. */
export function NoteList({ notes, onSave, onDelete, showKey }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [tags, setTags] = useState('');
  const [error, setError] = useState('');

  const start = (n: Note): void => { setEditing(n.id); setText(n.text); setTags(n.tags.join(', ')); setError(''); };
  const save = (n: Note): void => {
    const result = editNote(n, { text, tags: tags.split(',') }, new Date().toISOString());
    if (!result.ok) return setError(result.error);
    onSave(result.note);
    setEditing(null);
  };

  return (
    <ul className="notes">
      {notes.map((n) => (
        <li key={n.id}>
          <span className="status">{n.scope}{showKey ? ` · ${n.key}` : ''}{n.rating ? ` · ${stars(n.rating)}` : ''}{n.seenOn ? ` · seen ${n.seenOn}` : ''}{n.route ? ` on ${n.route}` : ''}</span>
          {editing === n.id ? (
            <>
              <textarea value={text} maxLength={2000} rows={3} onChange={(e) => setText(e.target.value)} aria-label="Note text" />
              <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="tags, separated by commas" aria-label="Tags" />
              {error && <span className="error" role="alert">{error}</span>}
              <span className="row"><button type="button" onClick={() => save(n)}>Save</button><button type="button" onClick={() => setEditing(null)}>Cancel</button></span>
            </>
          ) : (
            <>
              <p>{n.text}</p>
              {n.tags.length > 0 && <span className="status">{n.tags.map((t) => `#${t}`).join(' ')}</span>}
              <span className="row"><button type="button" onClick={() => start(n)}>Edit</button><button type="button" onClick={() => onDelete(n.id)}>Delete</button></span>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
