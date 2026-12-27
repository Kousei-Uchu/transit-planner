import { useEffect, useState } from 'react';

/** One reading from the device, with the moment the browser took it (ms since the Unix epoch). */
export interface DeviceFix {
  lat: number;
  lon: number;
  accuracyM: number;
  takenAtMs: number;
}

export interface GeolocationState {
  fix: DeviceFix | undefined;
  /** A short sentence for the traveller, or empty when nothing is wrong. */
  error: string;
}

/** Turns the browser's numeric error code into something a traveller can act on. */
function explain(error: GeolocationPositionError): string {
  if (error.code === error.PERMISSION_DENIED) return 'Location is blocked for this page. Allow it in the browser settings to follow a journey.';
  if (error.code === error.POSITION_UNAVAILABLE) return 'Your position is not available right now (no signal?). The last known position is used.';
  return 'Your position is taking too long. The last known position is used.';
}

/**
 * Watches the device position while `enabled` is true, and stops (so the GPS can sleep and the battery is spared) as soon
 * as it is false. Nothing is stored or sent anywhere: the position stays in this page's memory.
 */
export function useGeolocation(enabled: boolean): GeolocationState {
  const [fix, setFix] = useState<DeviceFix | undefined>(undefined);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!enabled) { setFix(undefined); setError(''); return; }
    if (!('geolocation' in navigator)) { setError('This browser cannot give a position.'); return; }
    const id = navigator.geolocation.watchPosition(
      (p) => { setFix({ lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: p.coords.accuracy, takenAtMs: p.timestamp }); setError(''); },
      (e) => setError(explain(e)),
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [enabled]);

  return { fix, error };
}

/** Keeps the screen on while `enabled` is true, where the browser allows it. Failure is ignored: the journey still works. */
export function useScreenWake(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    let cancelled = false;
    const acquire = (): void => {
      navigator.wakeLock.request('screen').then((l) => { if (cancelled) void l.release(); else lock = l; }).catch(() => undefined);
    };
    acquire();
    // The browser drops the lock when the page is hidden, so ask again when it comes back.
    const onVisible = (): void => { if (document.visibilityState === 'visible') acquire(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { cancelled = true; document.removeEventListener('visibilitychange', onVisible); void lock?.release(); };
  }, [enabled]);
}
