import { useEffect, useRef, useState } from 'react';
import type { Journey, MultiStopRequest, MultiStopResult } from '@transit/engine';
import {
  EXACT_UP_TO_DEFAULT, MAX_FORM_STOPS, buildMultiStopRequest, describeProblem, newStopDraft, viewPlan,
  type PlaceGroup, type PlaceHit, type PlanView, type StopDraft,
} from '@transit/app-core';
import { PlaceInput } from './PlaceInput';

interface Props {
  groups: PlaceGroup[];
  /** Start place, date and leave time are the planner's own fields, shared with the single trip form. */
  origin: PlaceHit | null;
  date: string;
  time: string;
  /** Runs the request in the planner worker. Rejects with a message when the planner fails. */
  run: (request: MultiStopRequest) => Promise<{ result: MultiStopResult; ms: number }>;
  /** The hop to draw on the map, or null for none. */
  onShowHop: (journey: Journey | null) => void;
}

interface Shown { view?: PlanView; problem?: string; ms: number; method: MultiStopResult['method']; searches: number }

/**
 * Plan a trip with several stops. The order is as typed unless "best order" is ticked (docs/open-questions.md Q29).
 * Planning runs only when the button is pressed, because a best-order search over several stops can take seconds.
 */
export function MultiStopPanel({ groups, origin, date, time, run, onShowHop }: Props) {
  const nextId = useRef(2);
  const ticket = useRef(0);
  const [stops, setStops] = useState<StopDraft[]>([newStopDraft('s1')]);
  const [end, setEnd] = useState<'last' | 'origin'>('last');
  const [bestOrder, setBestOrder] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const [pickedRow, setPickedRow] = useState<number | null>(null);

  const clearResult = (): void => { ticket.current += 1; setShown(null); setPickedRow(null); setErrors([]); setBusy(false); onShowHop(null); };
  // A change to the shared start, date or time makes an earlier result out of date.
  useEffect(() => { clearResult(); }, [origin, date, time]); // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (next: StopDraft[]): void => { setStops(next); clearResult(); };
  const patch = (id: string, change: Partial<StopDraft>): void => edit(stops.map((s) => (s.id === id ? { ...s, ...change } : s)));
  const add = (): void => { if (stops.length < MAX_FORM_STOPS) edit([...stops, newStopDraft(`s${nextId.current++}`)]); };
  const remove = (id: string): void => edit(stops.filter((s) => s.id !== id));
  const move = (index: number, by: -1 | 1): void => {
    const to = index + by;
    if (to < 0 || to >= stops.length) return;
    const copy = [...stops];
    [copy[index], copy[to]] = [copy[to]!, copy[index]!];
    edit(copy);
  };

  const plan = async (): Promise<void> => {
    const built = buildMultiStopRequest({ origin, date, leaveAt: time, stops, end, bestOrder });
    if (!built.ok) { setErrors(built.errors); setShown(null); return; }
    setErrors([]); setShown(null); setPickedRow(null); onShowHop(null);
    const mine = ++ticket.current;
    setBusy(true);
    try {
      const { result, ms } = await run(built.request);
      if (mine !== ticket.current) return;
      const base = { ms, method: result.method, searches: result.searches };
      const view = viewPlan(result, built.request);
      setShown(view ? { ...base, view } : { ...base, problem: result.problem ? describeProblem(result.problem, built.request.stops) : 'No plan was found.' });
    } catch (e) {
      if (mine === ticket.current) setErrors([e instanceof Error ? e.message : String(e)]);
    } finally {
      if (mine === ticket.current) setBusy(false);
    }
  };

  const pickRow = (index: number, journey: Journey): void => {
    const same = pickedRow === index;
    setPickedRow(same ? null : index);
    onShowHop(same ? null : journey);
  };

  return (
    <section className="multistop" aria-label="Trip with several stops">
      <p className="status">The start, date and leave time are the fields above. Add each place you need to go to, in order.</p>
      <ol className="stoplist">
        {stops.map((s, i) => (
          <li key={s.id}>
            <PlaceInput label={`Stop ${i + 1}`} groups={groups} value={s.place} onChange={(hit) => patch(s.id, { place: hit })} />
            <div className="stopfields">
              <label className="field"><span>Stay (min)</span><input type="number" min="0" max="1440" step="1" inputMode="numeric" placeholder="0" value={s.stayMin} onChange={(e) => patch(s.id, { stayMin: e.target.value })} /></label>
              <label className="field"><span>Arrive by</span><input type="time" value={s.arriveBy} onChange={(e) => patch(s.id, { arriveBy: e.target.value })} /></label>
              <label className="field"><span>Not before</span><input type="time" value={s.openFrom} onChange={(e) => patch(s.id, { openFrom: e.target.value })} /></label>
            </div>
            <div className="row stopbuttons">
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move stop ${i + 1} up`}>Up</button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === stops.length - 1} aria-label={`Move stop ${i + 1} down`}>Down</button>
              <button type="button" onClick={() => remove(s.id)} disabled={stops.length === 1} aria-label={`Remove stop ${i + 1}`}>Remove</button>
            </div>
          </li>
        ))}
      </ol>
      <button type="button" onClick={add} disabled={stops.length >= MAX_FORM_STOPS}>Add a stop</button>

      <label className="field">
        <span>When the last stop is done</span>
        <select value={end} onChange={(e) => { setEnd(e.target.value as 'last' | 'origin'); clearResult(); }}>
          <option value="last">Finish there</option>
          <option value="origin">Go back to where I started</option>
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={bestOrder} onChange={(e) => { setBestOrder(e.target.checked); clearResult(); }} />
        <span>Find the best order</span>
      </label>
      <p className="status">
        {bestOrder
          ? `Stops may be reordered to finish sooner, and the time saved is shown. Every order is checked for up to ${EXACT_UP_TO_DEFAULT} stops; with more, a good order is searched for but not proven best. A search can take a few seconds.`
          : 'Stops are visited in the order above and never move.'}
      </p>

      <button type="button" className="primary" onClick={() => void plan()} disabled={busy || groups.length === 0}>{busy ? 'Planning…' : 'Plan trip'}</button>
      {errors.length > 0 && <ul className="error" role="alert">{errors.map((m) => <li key={m}>{m}</li>)}</ul>}

      {shown?.problem && <p className="error" role="alert">{shown.problem}</p>}
      {shown?.view && (
        <div className="multiresult" aria-live="polite">
          <p><strong>{shown.view.finish}</strong></p>
          <p className="status">{shown.view.orderNote}</p>
          {shown.view.saving && <p className="saving">{shown.view.saving}</p>}
          <ol className="visits">
            {shown.view.rows.map((row, i) => (
              <li key={`${row.title}${i}`} className={pickedRow === i ? 'on' : ''}>
                <button type="button" onClick={() => pickRow(i, row.journey)} aria-pressed={pickedRow === i}>
                  <strong>{row.title}</strong>
                  <span>{row.hop}</span>
                  <span>{row.arrive}</span>
                  {row.wait && <span className="live warn">{row.wait}</span>}
                  {row.stay && <span>{row.stay}</span>}
                  {row.deadline && <span className="live">{row.deadline}</span>}
                </button>
              </li>
            ))}
          </ol>
          <p className="status">Scheduled times only: live delays are not applied to multi-stop trips yet. Tap a stop to see how you get there on the map.</p>
        </div>
      )}
      {shown && <p className="status">Planned in {shown.ms} ms with {shown.searches} journey search{shown.searches === 1 ? '' : 'es'} ({shown.method} order).</p>}
    </section>
  );
}
