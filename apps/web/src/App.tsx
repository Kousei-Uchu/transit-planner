import { useEffect, useMemo, useRef, useState } from 'react';
import { calibrationSummary, emptyCalibration, personalisedWalking, type CalibrationState, type Journey, type JourneyQuery, type MultiStopRequest, type MultiStopResult } from '@transit/engine';
import {
  alertsForAll, alertsUrlFromLiveUrl, applyLiveToAll, effectLabel, fetchAlerts, fetchLive, fetchVehicles, liveRequestFor, vehiclesUrlFromLiveUrl, disruptionNote, journeyAlertNote, journeyLiveNote, journeyLiveSeverity, legLiveNote,
  replanDisrupted, safeAlertUrl, stripFeedPrefix,
  type AlertsResponse, type LiveAlert, type LiveResponse, type MatchedAlert, type ReplanResult, type VehiclesResponse,
} from '@transit/realtime';
import { estimateJourneyFare, estimatePartyFare, formatFare, type PartyCounts, type PassengerType } from '@transit/fares';
import { MapView } from './components/MapView';
import { PlaceInput } from './components/PlaceInput';
import { PartyPicker } from './components/PartyPicker';
import { CompareDrive } from './components/CompareDrive';
import { MultiStopPanel } from './components/MultiStopPanel';
import {
  MODE_STYLE, addSavedTrip, emptySavedTrips, findSameRoute, loadSavedTrips, persistSavedTrips, removeSavedTrip, renameSavedTrip, replanQuery,
  type SavedTrip, type SavedTripsState,
} from '@transit/app-core';
import { indexedDbSavedTripsStore } from './lib/savedTripsStore';
import { SavedTripsPanel } from './components/SavedTripsPanel';
import { routeChip, journeyVehicles, loadWalkRouter, matchNotes, vehicleMarkers, type Note } from '@transit/app-core';
import { VehiclePanel } from './components/VehiclePanel';
import { NavigationPanel } from './components/NavigationPanel';
import { WalkGuidancePanel } from './components/WalkGuidancePanel';
import {
  DEFAULT_WALK_LEARNING, learnFromWalk, loadCalibration, parseWalkLearningSettings, resetCalibration,
  type NavReplan, type WalkLearningSettings, type WatchOutcome,
} from '@transit/app-core';
import { NotesPanel } from './components/NotesPanel';
import { WalkPacePanel } from './components/WalkPacePanel';
import { indexedDbCalibrationStore, indexedDbWalkSettings } from './lib/walkStore';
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
  // Several people (M16): when set, every journey also gets a total for everyone.
  const [party, setParty] = useState<PartyCounts | null>(null);
  // Dollars already charged today and this Opal week (Monday to Sunday), typed by the traveller, so the caps can apply. Blank = unknown.
  const [spentToday, setSpentToday] = useState('');
  const [spentWeek, setSpentWeek] = useState('');
  const [alertsResponse, setAlertsResponse] = useState<AlertsResponse | null>(null);
  const [alertsError, setAlertsError] = useState('');
  // Alternatives for a disrupted journey (re-planned from where the traveller would be when it goes wrong).
  const pending = useRef(new Map<number, (journeys: Journey[]) => void>());
  const asyncId = useRef(1_000_000);
  // One place to one place, or a trip with several stops (M8). Several stops plan only when asked, and use the same start, date and time fields.
  const [tripMode, setTripMode] = useState<'single' | 'multi'>('single');
  const pendingMulti = useRef(new Map<number, { resolve: (r: { result: MultiStopResult; ms: number }) => void; reject: (e: Error) => void }>());
  // The hop of a multi-stop trip the traveller tapped, drawn on the map.
  const [multiHop, setMultiHop] = useState<Journey | null>(null);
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
  // Saved trips (M15), kept in this browser only. `openedTrip` is the one just planned again, to say whether its own route is still there.
  const [saved, setSaved] = useState<SavedTripsState>(emptySavedTrips);
  const [savedMessage, setSavedMessage] = useState('');
  const [openedTrip, setOpenedTrip] = useState<SavedTrip | null>(null);
  // Personal walking pace (M7). The log and the switch live only in this browser. Learning is off until the traveller turns it on.
  const [calibration, setCalibration] = useState<CalibrationState>(emptyCalibration);
  const [walkSettings, setWalkSettings] = useState<WalkLearningSettings>(DEFAULT_WALK_LEARNING);
  const [walkMessage, setWalkMessage] = useState('');
  const calibrationRef = useRef(calibration);
  const learnChain = useRef<Promise<void>>(Promise.resolve());
  const postedWalks = useRef(0);
  const walkSummary = useMemo(() => calibrationSummary(calibration), [calibration]);
  const walkReference = useMemo(() => personalisedWalking({ summary: walkSummary }), [walkSummary]);

  useEffect(() => {
    const w = new Worker(new URL('./worker/planner.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (event: MessageEvent<WorkerOut>) => {
      const m = event.data;
      if (m.type === 'ready') { setGroups(m.groups); setStatus(`Timetable ready (${m.loadMs} ms). Data from Transport for NSW, CC BY.`); }
      else if (m.type === 'multistop') {
        const waiting = pendingMulti.current.get(m.id);
        if (waiting) { pendingMulti.current.delete(m.id); waiting.resolve({ result: m.result, ms: m.ms }); }
      } else if (m.type === 'error' && m.id !== undefined && pendingMulti.current.has(m.id)) {
        const waiting = pendingMulti.current.get(m.id)!;
        pendingMulti.current.delete(m.id);
        waiting.reject(new Error(m.message));
      } else if (m.type === 'journeys') {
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
    void loadCalibration(indexedDbCalibrationStore).then((state) => { calibrationRef.current = state; setCalibration(state); });
    indexedDbWalkSettings.read().then((v) => setWalkSettings(parseWalkLearningSettings(v))).catch(() => { /* stays off */ });
  }, []);

  useEffect(() => { void loadSavedTrips(indexedDbSavedTripsStore).then(setSaved); }, []);

  const commitSaved = async (next: SavedTripsState, ok: string): Promise<void> => {
    const r = await persistSavedTrips(indexedDbSavedTripsStore, next);
    setSaved(r.state);
    setSavedMessage(r.saved ? ok : r.reason ?? 'The change could not be saved on this device.');
  };
  const saveTrip = (journey: Journey): void => {
    if (!from || !to) return;
    const r = addSavedTrip(saved, { id: crypto.randomUUID(), origin: from, destination: to, plannedDate: date, plannedDepartAt: parseClock(time), journey, passenger });
    if (!r.saved) { setSavedMessage(r.reason ?? 'Could not save the trip.'); return; }
    void commitSaved(r.state, `Saved as "${r.trip!.name}". Open Saved trips to plan it again.`);
  };
  const openSavedTrip = (trip: SavedTrip, when: 'now' | 'same-time'): void => {
    const q = replanQuery(trip, { kind: when });
    setTripMode('single');
    setOpenedTrip(trip);
    setSavedMessage('');
    setFrom({ name: trip.origin.name, lat: trip.origin.lat, lon: trip.origin.lon, modes: [], stopCount: 0 });
    setTo({ name: trip.destination.name, lat: trip.destination.lat, lon: trip.destination.lon, modes: [], stopCount: 0 });
    setDate(q.date);
    setTime(`${String(Math.floor(q.departAt / 3600) % 24).padStart(2, '0')}:${String(Math.floor((q.departAt % 3600) / 60)).padStart(2, '0')}`);
    if (trip.passenger) setPassenger(trip.passenger as PassengerType);
  };
  // Whether the opened trip's own route is among the journeys now shown; only while the same two places are still chosen.
  const openedNote = useMemo(() => {
    if (!openedTrip || !from || !to || journeys.length === 0) return '';
    const same = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): boolean => a.lat === b.lat && a.lon === b.lon;
    if (!same(from, openedTrip.origin) || !same(to, openedTrip.destination)) return '';
    const i = findSameRoute(openedTrip, journeys);
    return i === undefined ? `Your saved route "${openedTrip.name}" is not running in this search. These are the other ways.` : `Your saved route "${openedTrip.name}" is option ${i + 1} below.`;
  }, [openedTrip, from, to, journeys]);

  // Tell the planner when the learned pace changes, so later plans use it. The first, empty state needs no message.
  useEffect(() => {
    if (walkSummary.n === postedWalks.current) return;
    postedWalks.current = walkSummary.n;
    worker.current?.postMessage({ type: 'walking', summary: walkSummary } satisfies WorkerIn);
  }, [walkSummary]);

  const onWalkOutcome = (outcome: WatchOutcome): void => {
    // One walk at a time, so two finishing together cannot both start from the same log.
    learnChain.current = learnChain.current.then(async () => {
      const result = await learnFromWalk(indexedDbCalibrationStore, calibrationRef.current, outcome);
      calibrationRef.current = result.state;
      setCalibration(result.state);
      setWalkMessage(result.learned ? 'Learned from that walk.' : result.reason ?? '');
    });
  };
  const toggleWalkLearning = (learn: boolean): void => {
    const next = { learn };
    setWalkSettings(next);
    indexedDbWalkSettings.write(next).catch(() => setWalkMessage('The setting could not be saved on this device.'));
  };
  const forgetWalks = (): void => {
    learnChain.current = learnChain.current.then(async () => {
      try {
        const empty = await resetCalibration(indexedDbCalibrationStore);
        calibrationRef.current = empty; setCalibration(empty); setWalkMessage('Forgotten.');
      } catch { setWalkMessage('Could not clear the saved pace on this device.'); }
    });
  };

  useEffect(() => {
    if (tripMode !== 'single' || !from || !to) return;
    request.current += 1;
    const message: WorkerIn = { type: 'plan', id: request.current, query: { origin: { ...from }, destination: { ...to }, date, departAt: parseClock(time) } };
    worker.current?.postMessage(message);
  }, [from, to, date, time, tripMode]);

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
        if (!cancelled) setLiveError(`Live data unavailable (${e instanceof Error ? e.message : String(e)}). Showing timetable times.`);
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
        if (!cancelled) setAlertsError(`Service alerts unavailable (${e instanceof Error ? e.message : String(e)}). Showing no alerts.`);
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

  /**
   * Plans a multi-stop trip in the worker. Free order over several stops can take many seconds, so the wait is long
   * (2 minutes) and the main results are untouched. Resolves with the result, rejects on a planner error or a timeout.
   */
  const runMultiStop = (multiRequest: MultiStopRequest): Promise<{ result: MultiStopResult; ms: number }> =>
    new Promise((resolve, reject) => {
      const w = worker.current;
      if (!w) return reject(new Error('Planner is not ready.'));
      asyncId.current += 1;
      const id = asyncId.current;
      const timer = setTimeout(() => { pendingMulti.current.delete(id); reject(new Error('The planner took too long. Try fewer stops or turn off best order.')); }, 120_000);
      pendingMulti.current.set(id, {
        resolve: (r) => { clearTimeout(timer); resolve(r); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      w.postMessage({ type: 'multistop', id, request: multiRequest } satisfies WorkerIn);
    });

  /** Navigation: plan the rest of the followed journey again from where and when the tracker says. */
  const replanFromNavigation = (r: NavReplan): Promise<Journey[]> => {
    const last = shown[picked]?.legs[shown[picked]!.legs.length - 1];
    if (!last) return Promise.reject(new Error('No journey to plan again.'));
    const isoDate = planDate.includes('-') ? planDate : `${planDate.slice(0, 4)}-${planDate.slice(4, 6)}-${planDate.slice(6, 8)}`;
    return planAside({
      origin: { lat: r.from.lat, lon: r.from.lon, name: r.from.name ?? 'Your position' },
      destination: { lat: last.to.lat, lon: last.to.lon, name: last.to.name },
      date: isoDate,
      departAt: r.readyAtSec,
    });
  };

  /** Navigation: the traveller chose one of the new options, so it becomes the only journey shown. */
  const switchToJourney = (j: Journey): void => {
    setJourneys([j]); setPicked(0);
    setAlternatives(null); setAltPicked(null); setAltError('');
  };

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
  const partyFares = useMemo(() => shown.map((j) => (party && planDate ? estimatePartyFare(j, { date: planDate }, party) : null)), [shown, planDate, party]);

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

  // Where the tapped multi-stop hop starts and ends, for the map's two markers. Empty hops ("already there") have no ends.
  const hopEnds = useMemo(() => {
    const first = multiHop?.legs[0];
    const last = multiHop?.legs[multiHop.legs.length - 1];
    return { from: first ? { lat: first.from.lat, lon: first.from.lon } : null, to: last ? { lat: last.to.lat, lon: last.to.lon } : null };
  }, [multiHop]);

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
        <p className="status"><a href="/data.html">Browse the timetable data</a> · <a href="/boat.html">Plan a boat route</a> · <a href="/drive.html">Plan a drive</a> · <a href="/cycle.html">Plan a ride</a></p>
        <div className="modeswitch" role="group" aria-label="Trip type">
          <button type="button" className={tripMode === 'single' ? 'on' : ''} aria-pressed={tripMode === 'single'} onClick={() => { setTripMode('single'); setMultiHop(null); }}>One destination</button>
          <button type="button" className={tripMode === 'multi' ? 'on' : ''} aria-pressed={tripMode === 'multi'} onClick={() => setTripMode('multi')}>Several stops</button>
        </div>
        <PlaceInput label="From" groups={groups} value={from} onChange={setFrom} />
        {tripMode === 'single' && <PlaceInput label="To" groups={groups} value={to} onChange={setTo} />}
        <div className="when">
          <label className="field"><span>Date</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label className="field"><span>Leave at</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
        </div>
        {tripMode === 'multi' && <MultiStopPanel groups={groups} origin={from} date={date} time={time} run={runMultiStop} onShowHop={setMultiHop} />}
        {tripMode === 'single' && (
          <>
            <PartyPicker party={party} onChange={setParty} />
            {!party && <label className="field"><span>Fare type</span>
              <select value={passenger} onChange={(e) => setPassenger(e.target.value as PassengerType)}>
                <option value="adult">Adult</option>
                <option value="child">Child / Youth</option>
                <option value="concession">Concession</option>
                <option value="gold">Gold Opal (Senior / Pensioner)</option>
              </select>
            </label>}
            {!party && <div className="when">
              <label className="field"><span>Spent today ($)</span><input type="number" min="0" step="0.01" inputMode="decimal" placeholder="0" value={spentToday} onChange={(e) => setSpentToday(e.target.value)} /></label>
              <label className="field"><span>Spent this week ($)</span><input type="number" min="0" step="0.01" inputMode="decimal" placeholder="0" value={spentWeek} onChange={(e) => setSpentWeek(e.target.value)} /></label>
            </div>}
          </>
        )}
        {tripMode === 'single' && error && <p className="error" role="alert">{error}</p>}
        <p className="status" aria-live="polite">{tripMode === 'single' || groups.length === 0 ? status : ''}</p>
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
        <SavedTripsPanel trips={saved.trips} message={savedMessage} onOpen={openSavedTrip}
          onRename={(t, n) => void commitSaved(renameSavedTrip(saved, t.id, n), 'Renamed.')} onDelete={(t) => void commitSaved(removeSavedTrip(saved, t.id), 'Deleted.')} />
        {tripMode === 'single' && openedNote && <p className="status" aria-live="polite">{openedNote}</p>}
        <NotesPanel notes={notes} onSave={saveNote} onDelete={deleteNote} onImported={importedNotes} />
        <WalkPacePanel settings={walkSettings} summary={walkSummary} message={walkMessage} onToggle={toggleWalkLearning} onReset={forgetWalks} />
        {tripMode === 'single' && <NavigationPanel journey={shown[picked]} planDate={planDate} onReplan={replanFromNavigation} onSwitch={switchToJourney} learnWalks={walkSettings.learn} reference={walkReference} onWalkOutcome={onWalkOutcome} />}
        {tripMode === 'single' && <WalkGuidancePanel journey={shown[picked]} />}
        <ol className="journeys" hidden={tripMode === 'multi'}>
          {shown.map((j, i) => (
            <li key={i} className={i === picked ? 'on' : ''}>
              <button type="button" onClick={() => setPicked(i)}>
                <strong>{formatClock(j.departSec)} → {formatClock(j.live && j.live.coverage !== 'none' ? j.live.arriveSec : j.arriveSec)}</strong>
                <span>{formatDuration(j.durationSec)} · {j.transfers} change{j.transfers === 1 ? '' : 's'}{fares[i] && fares[i]!.parts.length > 0 ? ` · ${partyFares[i] ? `fare est. ${partyFares[i]!.display} for ${partyFares[i]!.people}` : `fare est. ${formatFare(fares[i]!)}`}${fares[i]!.airportFeeCents > 0 ? ' + airport fee' : ''}` : ''}</span>
                {journeyLiveNote(j) && <span className={`live ${journeyLiveSeverity(j)}`}>{journeyLiveNote(j)}</span>}
                {i === picked && noteCount(j) > 0 && <span className="status">{noteCount(j)} note{noteCount(j) === 1 ? '' : 's'} on this journey</span>}
                {journeyAlertNote(shownAlerts[i]!) && <span className={`alertnote ${shownAlerts[i]!.severity}`}>{journeyAlertNote(shownAlerts[i]!)}</span>}
                <span className="chips">
                  {j.legs.map((leg, k) => leg.kind === 'walk'
                    ? <em key={k} className="chip walk">Walk</em>
                    : <em key={k} className="chip" style={routeChip({ mode: leg.mode, shortName: leg.routeShortName, id: leg.routeId })}>{leg.routeShortName || MODE_STYLE[leg.mode].label}</em>)}
                </span>
              </button>
              {i === picked && partyFares[i] && fares[i] && fares[i]!.parts.length > 0 && (
                <p className="status fare partyfare">
                  Estimated Opal fare for {partyFares[i]!.people} {partyFares[i]!.people === 1 ? 'person' : 'people'}: {partyFares[i]!.display}.{' '}
                  {partyFares[i]!.lines.map((l) => `${l.count} ${l.passenger === 'gold' ? 'Gold Opal' : l.passenger} at ${formatFare({ ...fares[i]!, uncertain: l.eachLowCents !== l.eachHighCents, lowCents: l.eachLowCents, highCents: l.eachHighCents, expectedCents: l.eachExpectedCents })} each`).join(', ')}.
                  {partyFares[i]!.incomplete ? ' Part of the trip could not be priced.' : ''} Estimates from scheduled times.
                </p>
              )}
              {i === picked && !partyFares[i] && fares[i] && fares[i]!.parts.length > 0 && (
                <p className="status fare" title={fares[i]!.tableId}>
                  Estimated Opal fare {formatFare(fares[i]!)}{fares[i]!.capped ? ' (daily cap)' : ''}{fares[i]!.weeklyCapped ? ' (weekly cap)' : ''}. {fares[i]!.notes.slice(1).join(' ')} Based on the {fares[i]!.tableId.replace('nsw-opal-', '')} price list.
                </p>
              )}
              {i === picked && fares[i] && fares[i]!.complete && fares[i]!.parts.length > 0 && (
                <CompareDrive opalCents={partyFares[i] ? partyFares[i]!.expectedCents + partyFares[i]!.airportFeeCents : fares[i]!.expectedCents + fares[i]!.airportFeeCents} />
              )}
              {i === picked && fares[i] && !fares[i]!.complete && (
                <p className="status fare">
                  Fare not estimated for regional services. <a href="https://transportnsw.info/regional-travel/booking-information/regional-tickets" target="_blank" rel="noreferrer">Regional tickets</a>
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
              {i === picked && <p><button type="button" onClick={() => saveTrip(j)}>Save this trip</button></p>}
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
      {tripMode === 'single'
        ? <MapView journey={journey} origin={from} destination={to} vehicles={markers} />
        : <MapView journey={multiHop} origin={hopEnds.from ?? from} destination={hopEnds.to} vehicles={[]} />}
    </div>
  );
}
