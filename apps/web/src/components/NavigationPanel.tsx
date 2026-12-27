import { useEffect, useMemo, useRef, useState } from 'react';
import type { Journey } from '@transit/engine';
import {
  describeNav, feedJourneyWatches, formatClock, parseClock, serviceClockSec, startJourneyWatches, trackJourney,
  type NavReplan, type NavState, type ReferenceWalking, type WalkWatch, type WatchOutcome,
} from '@transit/app-core';
import { useGeolocation, useScreenWake } from '../lib/geolocation';

interface Props {
  /** The selected journey with live data applied. Following continues as live data refreshes it. */
  journey: Journey | undefined;
  /** The date the journey was planned for (YYYY-MM-DD or YYYYMMDD). */
  planDate: string;
  /** Plans the rest of the trip again from where and when the replan says. Resolves with the options found. */
  onReplan: (replan: NavReplan) => Promise<Journey[]>;
  /** Makes the chosen option the journey being followed. */
  onSwitch: (journey: Journey) => void;
  /** Time the walking legs from the device position and report each finished walk. Off unless the traveller turned learning on. */
  learnWalks?: boolean;
  /** Where a walk's planned time comes from (never the personalised estimate). Needed when `learnWalks` is on. */
  reference?: ReferenceWalking;
  onWalkOutcome?: (outcome: WatchOutcome) => void;
}

/** How far outside a journey's own times a clock reading still counts as "this journey is happening". */
const BEFORE_WINDOW_SEC = 3 * 3600;
const AFTER_WINDOW_SEC = 2 * 3600;
/** A position older than this is called out, because the traveller may have moved a long way since. */
const STALE_FIX_MS = 60_000;

const RISK_TEXT: Record<'ok' | 'tight' | 'missed', string> = { ok: 'Connection ok', tight: 'Connection is tight', missed: 'Connection will be missed' };
const REPLAN_TEXT: Record<NavReplan['reason'], string> = {
  cancelled: 'A service on this journey is cancelled.',
  disrupted: 'This journey is disrupted.',
  'missed-vehicle': 'The vehicle has left.',
  'will-miss-connection': 'You are unlikely to make the next connection.',
  'off-route': 'You seem to be away from the route.',
};

/** The distinct places along a journey, used by the "pretend" test mode. */
function journeyPlaces(journey: Journey): { name: string; lat: number; lon: number }[] {
  const places = journey.legs.map((l) => l.from);
  const last = journey.legs[journey.legs.length - 1];
  if (last) places.push(last.to);
  return places.map((p) => ({ name: p.name, lat: p.lat, lon: p.lon }));
}

export function NavigationPanel({ journey, planDate, onReplan, onSwitch, learnWalks, reference, onWalkOutcome }: Props): JSX.Element | null {
  const [following, setFollowing] = useState(false);
  const [tickMs, setTickMs] = useState(() => Date.now());
  const [pretendPlace, setPretendPlace] = useState('');
  const [pretendTime, setPretendTime] = useState('');
  const [options, setOptions] = useState<Journey[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const usingDevice = following && pretendPlace === '';
  const { fix: deviceFix, error: deviceError } = useGeolocation(usingDevice);
  useScreenWake(following);

  // A new journey selected: stop following it, so the position is never judged against a journey the traveller did not pick.
  const journeyKey = journey ? `${journey.departSec}-${journey.legs.map((l) => (l.kind === 'transit' ? l.tripId : 'w')).join(',')}` : '';
  // The one exception is a switch the traveller chose here, after which following carries on with the new journey.
  const keepFollowing = useRef(false);
  useEffect(() => {
    if (keepFollowing.current) { keepFollowing.current = false; return; }
    setFollowing(false); setOptions(null); setProblem('');
  }, [journeyKey]);

  // Walk timing (M7). Only the real device position is ever used: a pretended position or time must never teach the app anything.
  const watches = useRef<WalkWatch[] | undefined>(undefined);
  useEffect(() => {
    watches.current = following && learnWalks && usingDevice && journey && reference ? startJourneyWatches(journey, reference) : undefined;
    // The journey's identity is what matters, not the object (it is rebuilt on every live refresh).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [following, learnWalks, usingDevice, journeyKey]);
  useEffect(() => {
    if (!deviceFix || !watches.current || !onWalkOutcome) return;
    const update = feedJourneyWatches(watches.current, { lat: deviceFix.lat, lon: deviceFix.lon, accuracyM: deviceFix.accuracyM, timeSec: deviceFix.takenAtMs / 1000 });
    watches.current = update.watches;
    update.outcomes.forEach(onWalkOutcome);
    // Only a new fix should feed the watches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceFix]);

  // The clock moves even when the position does not (waiting at a stop), so refresh the state every 5 seconds.
  useEffect(() => {
    if (!following) return;
    setTickMs(Date.now());
    const timer = setInterval(() => setTickMs(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, [following]);

  const places = useMemo(() => (journey ? journeyPlaces(journey) : []), [journey]);
  const clockSec = pretendTime ? parseClock(pretendTime) : serviceClockSec(planDate, new Date(tickMs));
  const pretended = pretendPlace === '' ? undefined : places[Number(pretendPlace)];
  const position = pretended
    ? { lat: pretended.lat, lon: pretended.lon, accuracyM: 10 }
    : deviceFix ? { lat: deviceFix.lat, lon: deviceFix.lon, accuracyM: deviceFix.accuracyM } : undefined;

  const outsideWindow = !!journey && clockSec !== undefined && (clockSec < journey.departSec - BEFORE_WINDOW_SEC || clockSec > journey.arriveSec + AFTER_WINDOW_SEC);

  const state: NavState | undefined = useMemo(() => {
    if (!following || !journey || !position || clockSec === undefined || outsideWindow) return undefined;
    return trackJourney(journey, { ...position, timeSec: clockSec });
    // The position object is rebuilt each render; its parts are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [following, journey, position?.lat, position?.lon, position?.accuracyM, clockSec, outsideWindow]);

  if (!journey) return null;

  const findOptions = async (replan: NavReplan): Promise<void> => {
    setBusy(true); setProblem(''); setOptions(null);
    try {
      const found = await onReplan(replan);
      setOptions(found);
      if (found.length === 0) setProblem('No other way found from there. Try again shortly.');
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const staleFix = usingDevice && deviceFix && tickMs - deviceFix.takenAtMs > STALE_FIX_MS;

  return (
    <section className="navpanel" aria-label="Follow this journey">
      {!following ? (
        <button type="button" onClick={() => setFollowing(true)}>Follow this journey</button>
      ) : (
        <>
          <button type="button" onClick={() => { setFollowing(false); setOptions(null); setProblem(''); }}>Stop following</button>
          {outsideWindow && <p className="status">This journey is not happening now (it runs {formatClock(journey.departSec)} to {formatClock(journey.arriveSec)}). Use the test controls below to try it.</p>}
          {!outsideWindow && !position && !deviceError && <p className="status" aria-live="polite">Waiting for your position…</p>}
          {deviceError && <p className="status error" role="alert">{deviceError}</p>}
          {staleFix && <p className="status warn">Last position is {Math.round((tickMs - deviceFix.takenAtMs) / 1000)} s old.</p>}
          {state && (
            <div aria-live="polite">
              <p className="navnow"><strong>{describeNav(state, journey)}</strong></p>
              {state.risk && <p className={`live ${state.risk.level === 'ok' ? '' : state.risk.level === 'tight' ? 'warn' : 'bad'}`}>{RISK_TEXT[state.risk.level]} ({state.risk.slackSec >= 0 ? `${Math.round(state.risk.slackSec / 60)} min spare` : `${Math.round(-state.risk.slackSec / 60)} min short`})</p>}
              <p className="status">Arriving about {formatClock(state.etaSec)}.</p>
              {state.replan && (
                <div className="disruption">
                  <p className="live bad">{REPLAN_TEXT[state.replan.reason]}</p>
                  <button type="button" disabled={busy} onClick={() => void findOptions(state.replan!)}>{busy ? 'Looking…' : `Plan another way from ${state.replan.from.name ?? 'here'}`}</button>
                </div>
              )}
            </div>
          )}
          {problem && <p className="status">{problem}</p>}
          {options && options.length > 0 && (
            <ol className="alts">
              {options.map((alt, i) => (
                <li key={i}>
                  <button type="button" onClick={() => { keepFollowing.current = true; onSwitch(alt); setOptions(null); }}>
                    <strong>{formatClock(alt.legs.find((l) => l.kind === 'transit')?.departSec ?? alt.departSec)} → {formatClock(alt.arriveSec)}</strong>
                    <span>{alt.transfers} change{alt.transfers === 1 ? '' : 's'}. Switch to this one.</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
          <details>
            <summary>Test without travelling</summary>
            <label className="field"><span>Pretend I am at</span>
              <select value={pretendPlace} onChange={(e) => setPretendPlace(e.target.value)}>
                <option value="">My real position</option>
                {places.map((p, i) => <option key={i} value={i}>{p.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Pretend the time is</span><input type="time" value={pretendTime} onChange={(e) => setPretendTime(e.target.value)} /></label>
            <p className="status">Leave the time empty to use the real clock. The position is sent nowhere.</p>
          </details>
        </>
      )}
    </section>
  );
}
