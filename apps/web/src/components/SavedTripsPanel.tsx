import { describeSavedTrip, formatClock, type SavedTrip } from '@transit/app-core';

interface Props {
  trips: readonly SavedTrip[];
  /** A plain sentence about the last save, delete or open, or empty. */
  message: string;
  onOpen: (trip: SavedTrip, when: 'now' | 'same-time') => void;
  onRename: (trip: SavedTrip, name: string) => void;
  onDelete: (trip: SavedTrip) => void;
}

/** The saved trips, kept in this browser only. Opening one plans it again, live; the saved journey is only a starting point. */
export function SavedTripsPanel({ trips, message, onOpen, onRename, onDelete }: Props) {
  return (
    <details className="savedtrips">
      <summary>Saved trips{trips.length > 0 ? ` (${trips.length})` : ''}</summary>
      {trips.length === 0 && <p className="status">No saved trips yet. Select a journey and choose "Save this trip".</p>}
      <ul>
        {trips.map((t) => (
          <li key={t.id}>
            <strong>{t.name}</strong>
            <span className="status">{t.origin.name} to {t.destination.name}</span>
            <span className="status">{describeSavedTrip(t, formatClock)}</span>
            <span className="row">
              <button type="button" onClick={() => onOpen(t, 'now')}>Plan again, leaving now</button>
              <button type="button" onClick={() => onOpen(t, 'same-time')}>At the saved time today</button>
              <button type="button" onClick={() => { const n = window.prompt('Name this trip', t.name); if (n !== null) onRename(t, n); }}>Rename</button>
              <button type="button" onClick={() => { if (window.confirm(`Delete "${t.name}"?`)) onDelete(t); }}>Delete</button>
            </span>
          </li>
        ))}
      </ul>
      {message && <p className="status" aria-live="polite">{message}</p>}
      <p className="status">Kept on this device only. Not shared with the iPhone app. The times shown are as it was planned; planning again uses today's timetable and live delays.</p>
    </details>
  );
}
