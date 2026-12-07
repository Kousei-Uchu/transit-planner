import { useEffect, useMemo, useRef, useState } from 'react';
import type { Journey, JourneyQuery } from '@transit/engine';
import {
  alertsForAll, alertsUrlFromLiveUrl, applyLiveToAll, effectLabel, fetchAlerts, fetchLive, fetchVehicles, liveRequestFor, vehiclesUrlFromLiveUrl, disruptionNote, journeyAlertNote, journeyLiveNote, journeyLiveSeverity, legLiveNote,
  replanDisrupted, safeAlertUrl, stripFeedPrefix,
  type AlertsResponse, type LiveAlert, type LiveResponse, type MatchedAlert, type ReplanResult, type VehiclesResponse,
} from '@transit/realtime';
import { estimateJourneyFare, formatFare, type PassengerType } from '@transit/fares';
import { MapView } from './components/MapView';
import { PlaceInput } from './components/PlaceInput';
import { MODE_STYLE, routeChip, journeyVehicles, loadWalkRouter, matchNotes, vehicleMarkers, type Note } from '@transit/app-core';
import { VehiclePanel } from './components/VehiclePanel';
import { NotesPanel } from './components/NotesPanel';
import { indexedDbNotesStore } from './lib/notesStore';
import type { PlaceGroup, PlaceHit } from '@transit/app-core';
import { formatClock, formatDuration, formatRange, parseClock, sydneyNow } from '@transit/app-core';
import type { WorkerIn, WorkerOut } from './worker/planner.worker';

/** Address of the live-delay proxy (apps/proxy), for example https://your-proxy.vercel.app/api/delays. Unset means scheduled times only. */
const LIVE_URL = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_LIVE_URL;
const LIVE_REFRESH_MS = 30_000;
/** Open the page with ?simulateCancel to pretend the first vehicle of the selected journey is cancelled. Needs no key or proxy; for trying the alternatives feature. */
/** Address of the alerts endpoint. Defaults to the delays address with /delays swapped for /alerts (same proxy). */
const ALERTS_URL = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_ALERTS_URL || alertsUrlFromLiveUrl(LIVE_URL);
const ALERTS_REFRESH_MS = 5 * 60_000;
/** Address of the vehicles endpoint. Defaults to the delays address with /delays swapped for /vehicles (same proxy). */
const VEHICLES_URL = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_VEHICLES_URL || vehiclesUrlFromLiveUrl(LIVE_URL);
const VEHICLES_REFRESH_MS = 30_000;
/** Open the page with ?simulateAlert to add two made-up alerts to the selected journey (its first vehicle's route, and the stop it gets off at). Needs no key or proxy. */
const SIMULATE_ALERT = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('simulateAlert');
const SIMULATE_CANCEL = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('simulateCancel');

export function App() {
  const worker = useRef<Worker>();
  const request = useRef(0);
  const [groups, setGroups] = useState<PlaceGroup[]>([]);
  const [status, setStatus] = useState('Loading timetable…');
  // Whether walking paths on the map come from the on-device walking graph (walkgraph.bin) or the public foot router.
  const [walkSource, setWalkSource] = useState<'loading' | 'device' | 'remote'>('loading');
  useEffect(() => { void loadWalkRouter().then((r) => setWalkSource(r ? 'device' : 'remote')); }, []);
  const [from, setFrom] = useState<PlaceHit | null>(null);
  const [to, setTo] = useState<PlaceHit | null>(null);
  const [date, setDate] = useState(() => sydneyNow().date);
  const [time, setTime] = useState(() => sydneyNow().time);
  const [journeys, setJourneys] = useState<Journey[]>([]);
  const [picked, setPicked] = useState(0);
  const [error, setError] = useState('');
  const [planDate, setPlanDate] = useState('');
  const [live, setLive] = useState<LiveResponse | null>(null);
  const [liveError, setLiveError] = useState('');
  const [passenger, setPassenger] = useState<PassengerType>('adult');
  // Dollars already charged today and this Opal week (Monday to Sunday), typed by the traveller, so the caps can apply. Blank = unknown.
  const [spentToday, setSpentToday] = useState('');
  const [spentWeek, setSpentWeek] = useState('');
  const [alertsResponse, setAlertsResponse] = useState<AlertsResponse | null>(null);
  const [alertsError, setAlertsError] = useState('');
  // Alternatives for a disrupted journey (re-planned from where the traveller would be when it goes wrong).
  const pending = useRef(new Map<number, (journeys: Journey[]) => void>());
  const asyncId = useRef(1_000_000);
  const [alternatives, setAlternatives] = useState<{ index: number; result: ReplanResult } | null>(null);
  const [altBusy, setAltBusy] = useState(false);
  const [altError, setAltError] = useState('');
  const [altPicked, setAltPicked] = useState<number | null>(null);
  // Vehicles (position, occupancy, carriages) for the selected journey only, and the traveller's notes (kept on this device).
  const [vehiclesResponse, setVehiclesResponse] = useState<VehiclesResponse | null>(null);
  const [vehiclesError, setVehiclesError] = useState('');
  const [typedSets, setTypedSets] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Note[]>([]);
  const [notesError, setNotesError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const w = new Worker(new URL('./worker/planner.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (event: MessageEvent<WorkerOut>) => {
      const m = event.data;
      if (m.type === 'ready') { setGroups(m.groups); setStatus(`Timetable ready (${m.loadMs} ms). Data from Transport for NSW, CC BY.`); }
      else if (m.type === 'journeys') {
        const waiting = pending.current.get(m.id);
        if (waiting) { pending.current.delete(m.id); waiting(m.journeys); return; }
        if (m.id !== request.current) return;
        setJourneys(m.journeys); setPlanDate(m.date); setPicked(0); setError('');
        setAlternatives(null); setAltPicked(null); setAltError('');
        setStatus(`${m.journeys.length} option${m.journeys.length === 1 ? '' : 's'} in ${m.ms} ms.${LIVE_URL ? '' : ' Scheduled times only (live data not set up).'}`);
      } else { setError(m.message); setStatus(''); }
    };
    worker.current = w;
    return () => w.terminate();
  }, []);

  useEffect(() => {
    if (!from || !to) return;
    request.current += 1;
    const message: WorkerIn = { type: 'plan', id: request.current, query: { origin: { ...from }, destination: { ...to }, date, departAt: parseClock(time) } };
    worker.current?.postMessage(message);
  }, [from, to, date, time]);

  // Live data: ask the proxy about the trips in these journeys now, then every 30 s while the page is visible.
  useEffect(() => {
    setLive(null);
    setLiveError('');
    if (!LIVE_URL || journeys.length === 0 || !planDate) return;
    let cancelled = false;
    const load = async (): Promise<void> => {
      if (document.hidden) return;
      try {
        const response = await fetchLive(LIVE_URL, journeys, planDate);
        if (!cancelled) { setLive(response); setLiveError(''); }
      } catch (e) {
        if (!cancelled) setLiveError(`${e instanceof Error ? e.message : String(e)} Showing timetable times.`);
      }
    };
    void load();
    const timer = setInterval(() => void load(), LIVE_REFRESH_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [journeys, planDate]);

  // Service alerts: one request with no parameters (the proxy never learns which journey you are looking at), then every 5 minutes.
  const haveJourneys = journeys.length > 0;
  useEffect(() => {
    setAlertsResponse(null);
    setAlertsError('');
    if (!ALERTS_URL || !haveJourneys) return;
    let cancelled = false;
    const load = async (): Promise<void> => {
      if (document.hidden) return;
      try {
        const response = await fetchAlerts(ALERTS_URL);
        if (!cancelled) { setAlertsResponse(response); setAlertsError(''); }
      } catch (e) {
        if (!cancelled) setAlertsError(`${e instanceof Error ? e.message : String(e)} Showing no alerts.`);
      }
    };
    void load();
    const timer = setInterval(() => void load(), ALERTS_REFRESH_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [haveJourneys, planDate]);

  // Notes: load once from IndexedDB. A failure is shown; the app still works without notes.
  useEffect(() => {
    indexedDbNotesStore.list().then(setNotes).catch((e: unknown) => setNotesError(`Notes are unavailable: ${e instanceof Error ? e.message : String(e)}`));
  }, []);
  const saveNote = (note: Note): void => {
    setNotes((prev) => [...prev.filter((n) => n.id !== note.id), note]);
    indexedDbNotesStore.put(note).catch((e: unknown) => setNotesError(`Could not save the note: ${e instanceof Error ? e.message : String(e)}`));
  };
  const deleteNote = (id: string): void => {
    setNotes((prev) => prev.filter((n) => n.id !== id));
    indexedDbNotesStore.remove(id).catch((e: unknown) => setNotesError(`Could not delete the note: ${e instanceof Error ? e.message : String(e)}`));
  };
  const importedNotes = (merged: Note[], changed: Note[]): void => {
    setNotes(merged);
    for (const n of changed) indexedDbNotesStore.put(n).catch((e: unknown) => setNotesError(`Could not save an imported note: ${e instanceof Error ? e.message : String(e)}`));
  };

  // Vehicles: ask the proxy only about the trips of the SELECTED journey (trip ids and modes only), now and every 30 s while the page is visible.
  const selectedJourney = journeys[picked];
  const vehicleKey = useMemo(() => {
    const r = liveRequestFor(selectedJourney ? [selectedJourney] : []);
    return `${r.modes.join(',')}|${r.tripIds.join(',')}`;
  }, [selectedJourney]);
  useEffect(() => {
    setVehiclesResponse(null);
    setVehiclesError('');
    if (!VEHICLES_URL || !selectedJourney) return;
    const request = liveRequestFor([selectedJourney]);
    if (request.tripIds.length === 0) return;
    let cancelled = false;
    const load = async (): Promise<void> => {
      if (document.hidden) return;
      try {
        const response = await fetchVehicles(VEHICLES_URL, request.modes, request.tripIds);
        if (!cancelled) { setVehiclesResponse(response); setVehiclesError(''); setNowMs(Date.now()); }
      } catch (e) {
        if (!cancelled) setVehiclesError(`${e instanceof Error ? e.message : String(e)} Showing no vehicle positions.`);
      }
    };
    void load();
    const timer = setInterval(() => void load(), VEHICLES_REFRESH_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [vehicleKey]);

  /** Plans in the worker without touching the main results. Resolves with the journeys, rejects on a planner error. */
  const planAside = (query: JourneyQuery): Promise<Journey[]> =>
    new Promise((resolve, reject) => {
      const w = worker.current;
      if (!w) return reject(new Error('Planner is not ready.'));
      asyncId.current += 1;
      const id = asyncId.current;
      const timer = setTimeout(() => { pending.current.delete(id); reject(new Error('The planner took too long.')); }, 15_000);
      pending.current.set(id, (found) => { clearTimeout(timer); resolve(found); });
      w.postMessage({ type: 'plan', id, query } satisfies WorkerIn);
    });

  const findAlternatives = async (index: number): Promise<void> => {
    const disrupted = shown[index];
    if (!disrupted || (!LIVE_URL && !SIMULATE_CANCEL) || altBusy) return;
    setAltBusy(true); setAltError(''); setAltPicked(null);
    try {
      const result = await replanDisrupted({
        journey: disrupted,
        serviceDate: planDate,
        response: effectiveLive,
        plan: planAside,
        fetchLive: async (found) => (LIVE_URL ? fetchLive(LIVE_URL, found, planDate) : null),
      });
      if (!result) setAltError('Nothing is wrong with this journey at current times.');
      else { setAlternatives({ index, result }); if (result.journeys.length === 0) setAltError('No other way found from there. Try again shortly, or search again from your current position.'); }
    } catch (e) {
      setAltError(e instanceof Error ? e.message : String(e));
    } finally {
      setAltBusy(false);
    }
  };

  // With ?simulateCancel the selected journey's first vehicle is reported cancelled, on top of any real live data.
  const effectiveLive = useMemo((): LiveResponse | null => {
    if (!SIMULATE_CANCEL) return live;
    const leg = journeys[picked]?.legs.find((l) => l.kind === 'transit');
    if (!leg || leg.kind !== 'transit') return live;
    const base: LiveResponse = live ?? { v: 1, fetchedAtMs: Date.now(), feeds: [], trips: {} };
    return { ...base, trips: { ...base.trips, [stripFeedPrefix(leg.tripId)]: { cancelled: true, stops: [] } } };
  }, [live, journeys, picked]);
  const shown = useMemo(() => applyLiveToAll(journeys, effectiveLive, planDate), [journeys, effectiveLive, planDate]);

  // Fare estimates from the scheduled legs (Opal card or contactless). Labelled as estimates wherever shown.
  const fares = useMemo(() => {
    const cents = (v: string): number | undefined => {
      const n = Number(v);
      return v.trim() !== '' && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : undefined;
    };
    const spentTodayCents = cents(spentToday);
    const spentThisWeekCents = cents(spentWeek);
    return shown.map((j) => (planDate ? estimateJourneyFare(j, { date: planDate, passenger, spentTodayCents, spentThisWeekCents }) : null));
  }, [shown, planDate, passenger, spentToday, spentWeek]);

  // With ?simulateAlert two made-up alerts are added for the selected journey, on top of any real ones.
  const effectiveAlerts = useMemo((): AlertsResponse | null => {
    if (!SIMULATE_ALERT) return alertsResponse;
    const leg = journeys[picked]?.legs.find((l) => l.kind === 'transit');
    if (!leg || leg.kind !== 'transit') return alertsResponse;
    const fake: LiveAlert[] = [
      { id: 'simulated-route', effect: 'detour', header: `Simulated: buses and trains on ${leg.routeShortName || leg.mode} are on a detour`, description: 'This is a made-up alert from ?simulateAlert.\nIt matches because it names this route.', url: 'https://transport.nsw.gov.au', periods: [], entities: [{ route: stripFeedPrefix(leg.routeId) }] },
      ...(leg.to.stopId ? [{ id: 'simulated-stop', effect: 'accessibility_issue' as const, header: `Simulated: lift out of service at ${leg.to.name}`, periods: [], entities: [{ stop: stripFeedPrefix(leg.to.stopId) }] }] : []),
    ];
    const base: AlertsResponse = alertsResponse ?? { v: 1, fetchedAtMs: Date.now(), feed: { ok: true }, alerts: [] };
    return { ...base, alerts: [...fake, ...base.alerts] };
  }, [alertsResponse, journeys, picked]);
  // Matched against the live-adjusted journeys, so an alert is judged by when the vehicle really runs.
  const shownAlerts = useMemo(() => alertsForAll(shown, effectiveAlerts, planDate), [shown, effectiveAlerts, planDate]);
  const appliesTo = (j: Journey, m: MatchedAlert): string =>
    m.legIndexes.map((k) => { const l = j.legs[k]; return l && l.kind === 'transit' ? `${l.routeShortName || MODE_STYLE[l.mode].label} from ${l.from.name}` : ''; }).filter(Boolean).join(', ');
  // The map gets the planned journey, whose identity only changes on a new search, so a live refresh does not refit the map or refetch walking paths.
  const journey = useMemo(
    () => (altPicked !== null && alternatives ? alternatives.result.journeys[altPicked] : undefined) ?? journeys[picked] ?? null,
    [journeys, picked, alternatives, altPicked],
  );

  // The selected journey's vehicles joined to the response and to notes. The planned journey is used (its identity only changes on a new search).
  const legVehicles = useMemo(
    () => journeyVehicles(journeys[picked], vehiclesResponse, nowMs, typedSets),
    [journeys, picked, vehiclesResponse, nowMs, typedSets],
  );
  const markers = useMemo(() => vehicleMarkers(legVehicles), [legVehicles]);
  const noteCount = (j: Journey | undefined): number => {
    if (!j) return 0;
    const seen = new Set<string>();
    for (const lv of journeyVehicles(j, vehiclesResponse, nowMs, typedSets)) for (const n of matchNotes(notes, lv.context)) seen.add(n.id);
    return seen.size;
  };

  return (
    <div className="app">
      <aside>
        <h1>Sydney Transit Planner</h1>
        <p className="status"><a href="/data.html">Browse the timetable data</a></p>
        <PlaceInput label="From" groups={groups} value={from} onChange={setFrom} />
        <PlaceInput label="To" groups={groups} value={to} onChange={setTo} />
        <div className="when">
          <label className="field"><span>Date</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label className="field"><span>Leave at</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
        </div>
        <label className="field"><span>Fare type</span>
          <select value={passenger} onChange={(e) => setPassenger(e.target.value as PassengerType)}>
            <option value="adult">Adult</option>
            <option value="child">Child / Youth</option>
            <option value="concession">Concession</option>
            <option value="gold">Gold Opal (Senior / Pensioner)</option>
          </select>
        </label>
        <div className="when">
          <label className="field"><span>Spent today ($)</span><input type="number" min="0" step="0.01" inputMode="decimal" placeholder="0" value={spentToday} onChange={(e) => setSpentToday(e.target.value)} /></label>
          <label className="field"><span>Spent this week ($)</span><input type="number" min="0" step="0.01" inputMode="decimal" placeholder="0" value={spentWeek} onChange={(e) => setSpentWeek(e.target.value)} /></label>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <p className="status" aria-live="polite">{status}</p>
        {LIVE_URL && live && <p className="status">Live data updated {new Date(live.fetchedAtMs).toLocaleTimeString()}. Contains data from Transport for NSW.</p>}
        {liveError && <p className="status">{liveError}</p>}
        {(ALERTS_URL || SIMULATE_ALERT) && effectiveAlerts && <p className="status">Service alerts (next 48 hours) updated {new Date(effectiveAlerts.fetchedAtMs).toLocaleTimeString()}{effectiveAlerts.feed.stale ? ' (older copy)' : ''}.{effectiveAlerts.truncated ? ' Only the most serious alerts are shown.' : ''}</p>}
        {alertsError && <p className="status">{alertsError}</p>}
        {SIMULATE_ALERT && <p className="status live warn">Simulation: two made-up alerts are added to the selected journey.</p>}
        {vehiclesError && <p className="status">{vehiclesError}</p>}
        {notesError && <p className="status error" role="alert">{notesError}</p>}
        {SIMULATE_CANCEL && <p className="status live warn">Simulation: the first vehicle of the selected journey is pretended to be cancelled.</p>}
        {walkSource === 'device' && <p className="status">Walking paths are routed on this device from OpenStreetMap data (© OpenStreetMap contributors). Nothing is sent anywhere; a walk it cannot route is drawn as a straight line.</p>}
        {walkSource === 'remote' && <p className="status">Walking paths come from routing.openstreetmap.de, which receives the start and end of each walk you view.</p>}
        <NotesPanel notes={notes} onSave={saveNote} onDelete={deleteNote} onImported={importedNotes} />
        <ol className="journeys">
          {shown.map((j, i) => (
            <li key={i} className={i === picked ? 'on' : ''}>
              <button type="button" onClick={() => setPicked(i)}>
                <strong>{formatClock(j.departSec)} → {formatClock(j.live && j.live.coverage !== 'none' ? j.live.arriveSec : j.arriveSec)}</strong>
                <span>{formatDuration(j.durationSec)} · {j.transfers} change{j.transfers === 1 ? '' : 's'}{fares[i] && fares[i]!.parts.length > 0 ? ` · fare est. ${formatFare(fares[i]!)}${fares[i]!.airportFeeCents > 0 ? ' + airport fee' : ''}` : ''}</span>
                {journeyLiveNote(j) && <span className={`live ${journeyLiveSeverity(j)}`}>{journeyLiveNote(j)}</span>}
                {i === picked && noteCount(j) > 0 && <span className="status">{noteCount(j)} note{noteCount(j) === 1 ? '' : 's'} on this journey</span>}
                {journeyAlertNote(shownAlerts[i]!) && <span className={`alertnote ${shownAlerts[i]!.severity}`}>{journeyAlertNote(shownAlerts[i]!)}</span>}
                <span className="chips">
                  {j.legs.map((leg, k) => leg.kind === 'walk'
                    ? <em key={k} className="chip walk">Walk</em>
                    : <em key={k} className="chip" style={routeChip({ mode: leg.mode, shortName: leg.routeShortName, id: leg.routeId })}>{leg.routeShortName || MODE_STYLE[leg.mode].label}</em>)}
                </span>
              </button>
              {i === picked && fares[i] && fares[i]!.parts.length > 0 && (
                <p className="status fare" title={fares[i]!.tableId}>
                  Estimated Opal fare {formatFare(fares[i]!)}{fares[i]!.capped ? ' (daily cap)' : ''}{fares[i]!.weeklyCapped ? ' (weekly cap)' : ''}. {fares[i]!.notes.slice(1).join(' ')} Based on the {fares[i]!.tableId.replace('nsw-opal-', '')} price list.
                </p>
              )}
              {i === picked && (
                <ul className="legs">
                  {j.legs.map((leg, k) => (
                    <li key={k}>
                      {formatClock(leg.departSec)} {leg.kind === 'walk'
                        ? `Walk ${formatRange(leg.estimate.optimisticSec, leg.estimate.conservativeSec)} (${Math.round(leg.distanceM)} m) to ${leg.to.name}`
                        : `${MODE_STYLE[leg.mode].label} ${leg.routeShortName}: ${leg.from.name} → ${leg.to.name}, ${leg.stops.length - 1} stops${legLiveNote(leg) ? ` (${legLiveNote(leg)})` : ''}`}
                    </li>
                  ))}
                </ul>
              )}
              {i === picked && (
                <VehiclePanel
                  items={legVehicles}
                  notes={notes}
                  serviceDate={planDate}
                  vehiclesEnabled={Boolean(VEHICLES_URL)}
                  typedSetNumbers={typedSets}
                  onSetNumber={(tripKey, value) => setTypedSets((prev) => ({ ...prev, [tripKey]: value }))}
                  onSaveNote={saveNote}
                  onDeleteNote={deleteNote}
                />
              )}
              {i === picked && shownAlerts[i]!.matched.length > 0 && (
                <ul className="alerts" aria-label="Service alerts for this journey">
                  {shownAlerts[i]!.matched.map((m) => (
                    <li key={m.alert.id} className={m.severity}>
                      <strong>{effectLabel(m.alert.effect)}:</strong> {m.alert.header}
                      {appliesTo(j, m) && <span className="status"> Applies to {appliesTo(j, m)}.</span>}
                      {m.alert.description && <details><summary>Details</summary><p>{m.alert.description}</p></details>}
                      {safeAlertUrl(m.alert.url) && <a href={safeAlertUrl(m.alert.url)} target="_blank" rel="noopener noreferrer">More information</a>}
                    </li>
                  ))}
                </ul>
              )}
              {i === picked && j.live?.disruption && (
                <div className="disruption">
                  <p className="live bad">{disruptionNote(j)}</p>
                  {(LIVE_URL || SIMULATE_CANCEL) && <button type="button" disabled={altBusy} onClick={() => void findAlternatives(i)}>{altBusy ? 'Looking…' : 'Find alternatives'}</button>}
                  {altError && <p className="status">{altError}</p>}
                  {alternatives?.index === i && alternatives.result.journeys.length > 0 && (
                    <>
                      <p className="status">From {alternatives.result.disruption.from.name} at {formatClock(alternatives.result.disruption.readyAtSec)}, using live times from {new Date(alternatives.result.response?.fetchedAtMs ?? Date.now()).toLocaleTimeString()}. Not refreshed automatically.</p>
                      <ol className="alts">
                        {alternatives.result.journeys.map((alt, a) => (
                          <li key={a} className={a === altPicked ? 'on' : ''}>
                            <button type="button" onClick={() => setAltPicked(a === altPicked ? null : a)}>
                              <strong>{formatClock(alt.legs.find((l) => l.kind === 'transit')?.departSec ?? alt.departSec)} → {formatClock(alt.live && alt.live.coverage !== 'none' ? alt.live.arriveSec : alt.arriveSec)}</strong>
                              <span>{alt.transfers} change{alt.transfers === 1 ? '' : 's'}</span>
                              {journeyLiveNote(alt) && <span className={`live ${journeyLiveSeverity(alt)}`}>{journeyLiveNote(alt)}</span>}
                              <span className="chips">
                                {alt.legs.map((leg, k) => leg.kind === 'walk'
                                  ? <em key={k} className="chip walk">Walk</em>
                                  : <em key={k} className="chip" style={routeChip({ mode: leg.mode, shortName: leg.routeShortName, id: leg.routeId })}>{leg.routeShortName || MODE_STYLE[leg.mode].label}</em>)}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ol>
                    </>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
      </aside>
      <MapView journey={journey} origin={from} destination={to} vehicles={markers} />
    </div>
  );
}
