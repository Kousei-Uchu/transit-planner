import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { geocode, withoutStopRepeats } from '@transit/app-core';
import { MODE_STYLE } from '@transit/app-core';
import { searchGroups, type PlaceGroup, type PlaceHit } from '@transit/app-core';

interface Props { label: string; groups: PlaceGroup[]; value: PlaceHit | null; onChange: (hit: PlaceHit | null) => void }

export function PlaceInput({ label, groups, value, onChange }: Props) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [remote, setRemote] = useState<{ query: string; hits: PlaceHit[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const abort = useRef<AbortController>();
  const deferred = useDeferredValue(text);
  const local = useMemo(() => (open ? searchGroups(groups, deferred) : []), [groups, deferred, open]);
  const remoteHits = remote && remote.query === text.trim() ? remote.hits : [];

  const lookup = async (): Promise<void> => {
    const query = text.trim();
    if (query.length < 3) return;
    abort.current?.abort();
    abort.current = new AbortController();
    setBusy(true);
    setNote('');
    try {
      const found = await geocode(query, abort.current.signal);
      const hits = withoutStopRepeats(found, searchGroups(groups, query));
      setRemote({ query, hits });
      if (hits.length === 0) setNote(found.length > 0 ? 'Only stops or stations matched, and they are listed above.' : 'No address or place found in Greater Sydney, where the timetable is. Places outside it cannot be planned.');
    } catch (error) {
      if ((error as Error).name !== 'AbortError') setNote((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const choose = (hit: PlaceHit): void => { onChange(hit); setOpen(false); };

  return (
    <label className="field">
      <span>{label}</span>
      <input
        value={value ? value.name : text}
        placeholder="Station, stop, address or place"
        disabled={groups.length === 0}
        onFocus={() => { if (value) { onChange(null); setText(''); setRemote(null); } setOpen(true); }}
        onChange={(e) => { setText(e.target.value); setNote(''); setOpen(true); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void lookup(); } }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {open && text.trim().length > 0 && (
        <ul className="hits">
          {local.map((hit) => (
            <li key={`${hit.name}${hit.lat}`}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => choose(hit)}>
                {hit.name} <small>{hit.modes.map((m) => MODE_STYLE[m].label).join(', ')}</small>
              </button>
            </li>
          ))}
          {remoteHits.map((hit) => (
            <li key={`r${hit.lat}${hit.lon}`}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => choose(hit)}>
                {hit.name} <small>Address or place</small>
              </button>
            </li>
          ))}
          {text.trim().length >= 3 && (
            <li>
              <button type="button" className="geo" onMouseDown={(e) => e.preventDefault()} onClick={() => void lookup()} disabled={busy}>
                {busy ? 'Searching…' : `Search addresses and places for “${text.trim()}”`} <small>(sends the text to OpenStreetMap)</small>
              </button>
            </li>
          )}
          {note && <li className="note">{note}</li>}
        </ul>
      )}
    </label>
  );
}
