import { useEffect, useMemo, useRef, useState } from 'react';
import type { Journey } from '@transit/engine';
import {
  INITIAL_GUIDE_STATE, guidableWalks, loadWalkRouter, nextGuidableWalk, rerouteWalk, startWalkGuide, testFix, stepWalkGuide, distancePhrase,
  type GuideState, type GuideView, type WalkGuide,
} from '@transit/app-core';
import { CrossingPrefsEditor, loadCrossingPrefs, crossingSettings } from './CrossingPrefsEditor';
import { useGeolocation, useScreenWake } from '../lib/geolocation';

interface Props {
  /** The selected journey. Its walking legs can be guided one at a time. */
  journey: Journey | undefined;
}

const STATUS_TEXT: Record<GuideView['status'], string> = {
  on_route: 'On the walk',
  off_route: 'Away from the walk',
  poor_signal: 'Weak position',
  arrived: 'Arrived',
};

/**
 * Step-by-step walking directions for one walking leg of the journey (v88): the next turn and how far it is, metres left, a
 * line for crossings and other cautions, and optional spoken cues and vibration. The position stays in this page. It needs the
 * on-device walking graph; without it the panel says so. A slider under "Test without walking" replays the walk from the
 * desk. See `docs/walking-guidance.md` section 6.
 */
/** A short two-note chime made in the browser, so no sound file is needed. Silently does nothing where audio is not allowed. */
let audio: AudioContext | undefined;
function playChime(): void {
  try {
    audio ??= new AudioContext();
    void audio.resume();
    for (const [i, hz] of [880, 1175].entries()) {
      const tone = audio.createOscillator();
      tone.frequency.value = hz;
      tone.connect(audio.destination);
      tone.start(audio.currentTime + i * 0.18);
      tone.stop(audio.currentTime + i * 0.18 + 0.15);
    }
  } catch { /* no audio here */ }
}

export function WalkGuidancePanel({ journey }: Props): JSX.Element | null {
  const legs = useMemo(() => (journey ? guidableWalks(journey) : []), [journey]);
  const [choice, setChoice] = useState(0);
  const [active, setActive] = useState(false);
  const [problem, setProblem] = useState('');
  const [guide, setGuide] = useState<WalkGuide | undefined>(undefined);
  const [view, setView] = useState<GuideView | undefined>(undefined);
  const [speak, setSpeak] = useState(false);
  const [testPct, setTestPct] = useState<number | null>(null);
  const [testOffset, setTestOffset] = useState(0);
  const [testAcc, setTestAcc] = useState(8);
  const stateRef = useRef<GuideState>(INITIAL_GUIDE_STATE);
  const clockRef = useRef(0);
  const lastPosRef = useRef<{ lat: number; lon: number } | undefined>(undefined);
  const offeredRef = useRef(false);
  const [rerouting, setRerouting] = useState(false);

  const usingDevice = active && testPct === null;
  const { fix, error } = useGeolocation(usingDevice);
  useScreenWake(active);

  // A different journey or leg: stop, so the position is never judged against a walk the traveller did not pick.
  const key = journey ? `${journey.departSec}-${journey.legs.length}` : '';
  useEffect(() => { setChoice(0); setActive(false); setGuide(undefined); setView(undefined); setProblem(''); setTestPct(null); }, [key]);

  const start = async (which = choice): Promise<void> => {
    const entry = legs[which] ?? legs[0];
    if (!entry) return;
    setProblem('');
    const router = await loadWalkRouter();
    if (!router) { setProblem('Walking directions need the on-device walking graph, which is not loaded.'); return; }
    const walk = router.walk({ lat: entry.leg.from.lat, lon: entry.leg.from.lon }, { lat: entry.leg.to.lat, lon: entry.leg.to.lon });
    if (!walk) { setProblem('No footpath route was found for this walk.'); return; }
    stateRef.current = INITIAL_GUIDE_STATE; clockRef.current = 0; offeredRef.current = false;
    setChoice(which);
    setGuide(startWalkGuide(walk, { settings: crossingSettings(loadCrossingPrefs()) })); setView(undefined); setTestPct(null); setActive(true);
  };
  const stop = (): void => { setActive(false); setGuide(undefined); setView(undefined); setTestPct(null); window.speechSynthesis?.cancel(); };

  const deliver = (v: GuideView): void => {
    if (v.prompt?.haptic && 'vibrate' in navigator) navigator.vibrate(v.prompt.strength === 'firm' ? [200, 100, 200] : [120]);
    if (v.prompt?.chime) playChime();
    if (speak && v.speech && 'speechSynthesis' in window) window.speechSynthesis.speak(new SpeechSynthesisUtterance(v.speech));
    // Said once each time the offer appears, not on every fix.
    if (v.offerReroute && !offeredRef.current && speak && 'speechSynthesis' in window) {
      window.speechSynthesis.speak(new SpeechSynthesisUtterance('You are away from the walk. A new route can be found on the screen.'));
    }
    offeredRef.current = v.offerReroute;
  };

  /** Routes a new walk from the last position to the same destination and starts guiding it. The traveller asked for it; nothing switches by itself. */
  const findWayBack = async (): Promise<void> => {
    const from = lastPosRef.current;
    if (!guide || !from) return;
    setRerouting(true); setProblem('');
    try {
      const router = await loadWalkRouter();
      const walk = router ? rerouteWalk(router, guide, from) : null;
      if (!walk) { setProblem('No footpath route was found from here. Move closer to a street and try again.'); return; }
      stateRef.current = INITIAL_GUIDE_STATE; offeredRef.current = false;
      setGuide(startWalkGuide(walk, { settings: crossingSettings(loadCrossingPrefs()) })); setView(undefined); setTestPct(null);
    } finally {
      setRerouting(false);
    }
  };
  const feed = (f: { lat: number; lon: number; accuracyM: number; tSec: number }): void => {
    if (!guide) return;
    lastPosRef.current = { lat: f.lat, lon: f.lon };
    const r = stepWalkGuide(guide, stateRef.current, f);
    stateRef.current = r.state; setView(r.view); deliver(r.view);
  };

  // A real position.
  useEffect(() => {
    if (!active || !guide || testPct !== null || !fix) return;
    feed({ lat: fix.lat, lon: fix.lon, accuracyM: fix.accuracyM, tSec: fix.takenAtMs / 1000 });
    // Only a new fix should step the guide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fix]);

  // A test position from the slider: the walk is replayed as if walked at 1.25 m/s, so the timing of cues is realistic.
  const total = view?.totalM ?? (guide ? Math.max(1, ...[guide.manoeuvres[guide.manoeuvres.length - 1]?.alongM ?? 1]) : 1);
  // `advanceSec` is the time since the previous test position; 10 or more lets "away for 10 seconds" be tried without waiting.
  const sendTest = (pct: number, advanceSec = 4): void => {
    if (!guide) return;
    clockRef.current += advanceSec;
    const f = testFix(guide.path, (pct / 100) * total, testOffset, testAcc, clockRef.current);
    if (!f) return;
    setTestPct(pct);
    feed({ lat: f.lat, lon: f.lon, accuracyM: testAcc, tSec: f.tSec });
  };

  if (!journey || legs.length === 0) return null;
  const waiting = active && testPct === null && !view && !error;
  // After a walk is done, the next one is offered, never started: the traveller is on a vehicle in between.
  const upcoming = journey && legs[choice] ? nextGuidableWalk(journey, legs[choice]!.index) : null;

  return (
    <section className="navpanel" aria-label="Walking directions">
      {!active ? (
        <>
          {legs.length > 1 && (
            <label className="field"><span>Walk</span>
              <select value={choice} onChange={(e) => setChoice(Number(e.target.value))}>
                {legs.map((l, i) => <option key={l.index} value={i}>{l.leg.from.name ?? 'Start'} to {l.leg.to.name ?? 'end'} ({Math.round(l.leg.distanceM)} m)</option>)}
              </select>
            </label>
          )}
          <CrossingPrefsEditor />
          <button type="button" onClick={() => void start()}>Walking directions{legs.length === 1 ? ` (${Math.round(legs[0]!.leg.distanceM)} m)` : ''}</button>
          {problem && <p className="status error" role="alert">{problem}</p>}
        </>
      ) : (
        <>
          <button type="button" onClick={stop}>Stop directions</button>
          <label className="field"><span><input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} /> Speak directions</span></label>
          {error && <p className="status error" role="alert">{error}</p>}
          {waiting && <p className="status" aria-live="polite">Waiting for your position…</p>}
          {view && (
            <div aria-live="polite">
              <p className="navnow"><strong>{view.next ? view.next.text : view.status === 'arrived' ? 'You have arrived.' : STATUS_TEXT[view.status]}</strong></p>
              {view.next && <p className="status">Next in {distancePhrase(view.next.distanceM)}. {distancePhrase(view.leftM)} left.</p>}
              {view.status === 'arrived' && <p className="status">Walk finished.</p>}
              {view.status === 'arrived' && upcoming && (
                <button type="button" onClick={() => void start(legs.findIndex((l) => l.index === upcoming.index))}>
                  Next walk: {upcoming.leg.from.name ?? 'start'} to {upcoming.leg.to.name ?? 'end'} ({Math.round(upcoming.leg.distanceM)} m)
                </button>
              )}
              <progress max={1} value={view.fraction} aria-label="Walk progress" />
              <p className={`live ${view.status === 'on_route' || view.status === 'arrived' ? '' : 'warn'}`}>{STATUS_TEXT[view.status]}{view.note ? `. ${view.note}` : ''}</p>
              {view.keepGoing && <p className="status">{view.keepGoing}</p>}
              {view.offerReroute && (
                <button type="button" disabled={rerouting} onClick={() => void findWayBack()}>{rerouting ? 'Looking…' : 'Find a way back'}</button>
              )}
              {problem && <p className="status error" role="alert">{problem}</p>}
              {view.prompt?.speech && <p className="live warn" role="alert">{view.prompt.speech}</p>}
            </div>
          )}
          <details>
            <summary>Test without walking</summary>
            <label className="field"><span>Along the walk</span>
              <input type="range" min={0} max={100} step={1} value={testPct ?? 0} onChange={(e) => sendTest(Number(e.target.value))} />
            </label>
            <label className="field"><span>Metres to the left of the walk (negative for right)</span>
              <input type="number" min={-300} max={300} step={10} value={testOffset} onChange={(e) => setTestOffset(Number(e.target.value) || 0)} />
            </label>
            <label className="field"><span>Position accuracy</span>
              <select value={testAcc} onChange={(e) => setTestAcc(Number(e.target.value))}>
                <option value={8}>Good (8 m)</option>
                <option value={30}>Fair (30 m)</option>
                <option value={90}>Weak (90 m)</option>
              </select>
            </label>
            <button type="button" onClick={() => sendTest(testPct ?? 0)}>Send this position again (4 s later)</button>{' '}
            <button type="button" onClick={() => sendTest(testPct ?? 0, 10)}>Send it again 10 s later</button>
            <p className="status">The slider, offset and accuracy make up a position that is sent to the directions as if the phone gave it. Try 90 m off the walk, sent twice 10 s apart, to see "Find a way back". Your real position is not used while this is in use, and nothing is sent anywhere.</p>
          </details>
        </>
      )}
    </section>
  );
}
