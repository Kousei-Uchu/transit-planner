import { alertsUrlFromLiveUrl, vehiclesUrlFromLiveUrl } from '@transit/realtime';

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;

/** Address of the live-delay proxy (apps/proxy). Unset means the browser shows the schedule only. */
export const LIVE_URL: string | undefined = env?.VITE_LIVE_URL;
/** Address of the alerts endpoint. Defaults to the delays address with /delays swapped for /alerts (same proxy). */
export const ALERTS_URL: string | undefined = env?.VITE_ALERTS_URL || alertsUrlFromLiveUrl(LIVE_URL);
/** Address of the vehicles endpoint. Defaults to the delays address with /delays swapped for /vehicles (same proxy). */
export const VEHICLES_URL: string | undefined = env?.VITE_VEHICLES_URL || vehiclesUrlFromLiveUrl(LIVE_URL);

export const LIVE_REFRESH_MS = 30_000;
export const ALERTS_REFRESH_MS = 5 * 60_000;
export const VEHICLES_REFRESH_MS = 30_000;
