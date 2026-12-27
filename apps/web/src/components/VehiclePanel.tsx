import { useState } from 'react';
import { createNote, matchNotes, noteTargets, type LegVehicle, type Note, type NoteTarget } from '@transit/app-core';
import type { OccupancyLevel } from '@transit/realtime';
import { MODE_STYLE, routeChip } from '@transit/app-core';
import { newNoteId } from '../lib/notesStore';
import { NoteList } from './NoteList';

const OCCUPANCY_COLOUR: Record<OccupancyLevel, string> = {
  empty: '#15803d', many_seats: '#65a30d', few_seats: '#ca8a04', standing_room: '#ea580c', crushed: '#b91c1c', full: '#7f1d1d', not_accepting: '#4b5563',
};

interface Props {
  items: LegVehicle[];
  notes: Note[];
  serviceDate: string;
  onSetNumber: (tripKey: string, value: string) => void;
  typedSetNumbers: Readonly<Record<string, string>>;
  onSaveNote: (note: Note) => void;
  onDeleteNote: (id: string) => void;
  vehiclesEnabled: boolean;
}

function AddNote({ item, serviceDate, onSave }: { item: LegVehicle; serviceDate: string; onSave: (n: Note) => void }) {
  const targets: NoteTarget[] = noteTargets(item.context);
  const [targetIndex, setTargetIndex] = useState(0);
  const [text, setText] = useState('');
  const [tags, setTags] = useState('');
  const [rating, setRating] = useState('');
  const [error, setError] = useState('');
  if (targets.length === 0) return <p className="status">Nothing to attach a note to yet for this trip.</p>;
  const submit = (): void => {
    const target = targets[targetIndex] ?? targets[0]!;
    const made = createNote(
      { scope: target.scope, key: target.key, text, tags: tags.split(','), ...(rating ? { rating: Number(rating) } : {}), seenOn: serviceDate, route: item.leg.routeShortName },
      newNoteId(), new Date().toISOString(),
    );
    if (!made.ok) return setError(made.error);
    onSave(made.note);
    setText(''); setTags(''); setRating(''); setError('');
  };
  return (
    <div className="addnote">
      <label className="field"><span>Note on</span>
        <select value={targetIndex} onChange={(e) => setTargetIndex(Number(e.target.value))}>
          {targets.map((t, i) => <option key={`${t.scope}:${t.key}`} value={i}>{t.label} ({t.scope})</option>)}
        </select>
      </label>
      <label className="field"><span>Your note</span><textarea rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} /></label>
      <div className="when">
        <label className="field"><span>Tags</span><input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="comma separated" /></label>
        <label className="field"><span>Rating</span>
          <select value={rating} onChange={(e) => setRating(e.target.value)}><option value="">none</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select>
        </label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" onClick={submit}>Save note</button>
    </div>
  );
}

/** What is known about the vehicle on each transit leg of the selected journey, and the traveller's notes on it. Nothing here is guessed. */
export function VehiclePanel({ items, notes, serviceDate, onSetNumber, typedSetNumbers, onSaveNote, onDeleteNote, vehiclesEnabled }: Props) {
  if (items.length === 0) return null;
  return (
    <div className="vehicles" aria-label="Vehicles and notes for this journey">
      {!vehiclesEnabled && <p className="status">Live vehicle data is not set up, so only your notes are shown.</p>}
      {items.map((item) => {
        const { view } = item;
        const matched = matchNotes(notes, item.context);
        const style = MODE_STYLE[item.leg.mode];
        return (
          <details key={item.tripKey} className="vehicle">
            <summary>
              <em className="chip" style={routeChip({ mode: item.leg.mode, shortName: item.leg.routeShortName, id: item.leg.routeId })}>{item.leg.routeShortName || style.label}</em>{' '}
              {vehiclesEnabled ? view.headline : `${style.label} ${item.leg.routeShortName}`}
              {matched.length > 0 && <span className="status"> · {matched.length} note{matched.length === 1 ? '' : 's'}</span>}
            </summary>
            {vehiclesEnabled && (
              <>
                {view.present && view.fleet.found && <p className="status">Matched to {view.fleet.className} from the feed's model ({view.fleet.matchedOn}).</p>}
                {view.present && !view.fleet.found && <p className="status">{view.fleet.message}</p>}
                {view.setNumber && <p>Set {view.setNumber.value} <span className="status">({view.setNumber.source})</span></p>}
                {view.identity && <p>{view.identity.label} {view.identity.value} <span className="status">({view.identity.source})</span></p>}
                {view.modelDetail && <p className="status">{view.modelDetail}</p>}
                {view.occupancyText && <p>Occupancy: {view.occupancyText} <span className="status">(whole vehicle, from the feed)</span></p>}
                {view.airConditioning && <p className="status">{view.airConditioning}</p>}
                {view.wheelchairText && <p className="status">{view.wheelchairText} (from the feed)</p>}
                <p className="status">{view.position.text}</p>
                {view.consist.length > 0 && (
                  <>
                    <ol className="consist" aria-label="Carriages in the feed's order">
                      {view.consist.map((car) => (
                        <li key={car.order} style={{ background: car.occupancy ? OCCUPANCY_COLOUR[car.occupancy] : undefined }} className={car.occupancy ? 'has' : ''}
                          title={[car.label, car.typeName && car.typeName !== car.label ? `${car.typeName} (${car.typeSource})` : '', car.occupancyText ?? 'no occupancy data', ...car.facilities.map((f) => `${f.text} (${f.source})`)].filter(Boolean).join('. ')}>
                          <span>{car.label.replace(/^Car /, '')}</span>
                        </li>
                      ))}
                    </ol>
                    <ul className="status carlist">
                      {view.consist.filter((c) => c.occupancyText || c.typeName || c.facilities.length > 0).map((car) => (
                        <li key={car.order}>{car.label}: {[car.typeName ? `${car.typeName} (${car.typeSource})` : '', car.occupancyText ?? '', ...car.facilities.map((f) => `${f.text} (${f.source})`)].filter(Boolean).join(', ')}</li>
                      ))}
                    </ul>
                    {view.layoutNote && <p className="status">{view.layoutNote}</p>}
                  </>
                )}
                {item.leg.mode === 'rail' && (
                  <label className="field"><span>Set number (optional, typed by you)</span>
                    <input value={typedSetNumbers[item.tripKey] ?? ''} onChange={(e) => onSetNumber(item.tripKey, e.target.value)} placeholder="for example T 45" />
                  </label>
                )}
                {view.setNumberHint && !view.setNumber && <p className="status">{view.setNumberHint}</p>}
              </>
            )}
            {matched.length > 0 && <NoteList notes={matched} onSave={onSaveNote} onDelete={onDeleteNote} />}
            <AddNote item={item} serviceDate={serviceDate} onSave={onSaveNote} />
          </details>
        );
      })}
    </div>
  );
}
