import { useEffect, useState, type ReactNode } from 'react';
import type { TransitMode } from '@transit/engine';
import { MODE_STYLE, dataRouteHash, delayText, sydneyNow, type DataIndex, type DataRoute, type LiveAtStop } from '@transit/app-core';
import { fetchLiveTrips, isLiveMode, stripFeedPrefix, type LiveTrip } from '@transit/realtime';
import { LIVE_REFRESH_MS, LIVE_URL } from './config';

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

/** Exact id to index maps. The index's own maps are keyed by the realtime id, which two feeds can share, so exact ids are kept apart. */
export interface Lookup { index: DataIndex; stopIdx: Map<string, number>; routeIdx: Map<string, number> }

export function buildLookup(index: DataIndex): Lookup {
  const stopIdx = new Map<string, number>();
  const routeIdx = new Map<string, number>();
  index.tt.stops.forEach((s, i) => stopIdx.set(s.id, i));
  index.tt.routes.forEach((r, i) => routeIdx.set(r.id, i));
  return { index, stopIdx, routeIdx };
}

/** A stop by exact id, or by realtime id when no exact id matches. */
export function resolveStop(lookup: Lookup, id: string): number | undefined {
  return lookup.stopIdx.get(id) ?? lookup.index.stopByRealtimeId.get(stripFeedPrefix(id));
}

export function resolveRoute(lookup: Lookup, id: string): number | undefined {
  return lookup.routeIdx.get(id) ?? lookup.index.routeByRealtimeId.get(stripFeedPrefix(id));
}

// ---------------------------------------------------------------------------
// Small components
// ---------------------------------------------------------------------------

export function Link({ to, children, className }: { to: DataRoute; children: ReactNode; className?: string }) {
  return <a href={dataRouteHash(to)} className={className}>{children}</a>;
}

export function ModeChip({ mode }: { mode: TransitMode }) {
  return <span className="chip" style={{ background: MODE_STYLE[mode].color }}>{MODE_STYLE[mode].label}</span>;
}

export function Chips({ modes }: { modes: readonly TransitMode[] }) {
  return <span className="chips">{modes.map((m) => <ModeChip key={m} mode={m} />)}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function DateField({ value, onChange }: { value: string; onChange: (date: string) => void }) {
  return <input type="date" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} aria-label="Date" />;
}

export interface When { date: string; time: string }

export function WhenPicker({ when, onChange }: { when: When; onChange: (next: When) => void }) {
  return (
    <div className="when-picker">
      <label>Date <input type="date" value={when.date} onChange={(e) => e.target.value && onChange({ ...when, date: e.target.value })} /></label>
      <label>From <input type="time" value={when.time} onChange={(e) => e.target.value && onChange({ ...when, time: e.target.value })} /></label>
      <button type="button" onClick={() => onChange(sydneyNow())}>Now</button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Live data
// ---------------------------------------------------------------------------

export interface LiveState { trips: Record<string, LiveTrip>; error: string; fetchedAtMs?: number; enabled: boolean }

/**
 * Live status for some runs, refreshed every 30 s while the page is visible. Needs the proxy (VITE_LIVE_URL); without it `enabled` is
 * false and the page shows the schedule only. Trip ids may carry their feed prefix. At most 24 are asked about.
 */
export function useLiveTrips(tripIds: readonly string[], modes: readonly TransitMode[], date: string): LiveState {
  const [state, setState] = useState<Omit<LiveState, 'enabled'>>({ trips: {}, error: '' });
  const ids = [...new Set(tripIds.map(stripFeedPrefix))].sort();
  const liveModes = [...new Set(modes.filter(isLiveMode))].sort();
  const key = `${date}|${ids.join(',')}|${liveModes.join(',')}`;

  useEffect(() => {
    setState({ trips: {}, error: '' });
    const url = LIVE_URL;
    if (!url || ids.length === 0 || liveModes.length === 0) return;
    let cancelled = false;
    const load = async (): Promise<void> => {
      if (document.hidden) return;
      try {
        const response = await fetchLiveTrips(url, { modes: liveModes, tripIds: ids }, date);
        if (!cancelled) setState({ trips: response.trips, error: '', fetchedAtMs: response.fetchedAtMs });
      } catch (e) {
        if (!cancelled) setState({ trips: {}, error: `${e instanceof Error ? e.message : String(e)} Showing the schedule.` });
      }
    };
    void load();
    const timer = setInterval(() => void load(), LIVE_REFRESH_MS);
    return () => { cancelled = true; clearInterval(timer); };
    // The key holds everything the request depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return { ...state, enabled: Boolean(LIVE_URL) };
}

export function LiveNote({ live }: { live: LiveState }) {
  if (!live.enabled) return <p className="status">Schedule only. Set VITE_LIVE_URL to the delays proxy to see live delays here.</p>;
  if (live.error) return <p className="status error">{live.error}</p>;
  if (live.fetchedAtMs === undefined) return <p className="status">Asking the proxy for live data…</p>;
  const at = new Date(live.fetchedAtMs).toLocaleTimeString('en-AU', { timeZone: 'Australia/Sydney', hour12: false });
  return <p className="status">Live data as of {at} Sydney time. Runs the feed has nothing on show no live status.</p>;
}

export type Tone = 'ok' | 'warn' | 'bad' | 'none';

/** The words and colour for one run's live status. */
export function liveCell(status: LiveAtStop | undefined, enabled: boolean): { text: string; tone: Tone } {
  if (!status) return { text: enabled ? 'no live data' : '', tone: 'none' };
  if (status.cancelled) return { text: 'Cancelled', tone: 'bad' };
  if (status.skipped) return { text: 'Stop skipped', tone: 'warn' };
  if (status.delaySec === undefined) return { text: 'no live data', tone: 'none' };
  const minutes = Math.round(status.delaySec / 60);
  return { text: delayText(status.delaySec), tone: minutes >= 5 ? 'bad' : minutes >= 2 ? 'warn' : 'ok' };
}

export function LiveCell({ status, enabled }: { status: LiveAtStop | undefined; enabled: boolean }) {
  const cell = liveCell(status, enabled);
  return <span className={`live-cell ${cell.tone}`}>{cell.text}</span>;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/** "Central Station, Platform 16" gives "Platform 16". A name with no comma is returned whole. */
export function platformOf(stopName: string): string {
  const i = stopName.indexOf(',');
  return i >= 0 ? stopName.slice(i + 1).trim() : stopName;
}

const sydneyFormat = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

/** An alert period as text, in Sydney time. A null end is open-ended. */
export function formatPeriod([start, end]: [number | null, number | null]): string {
  const at = (sec: number): string => sydneyFormat.format(new Date(sec * 1000));
  if (start === null && end === null) return 'Always active';
  if (start === null) return `Until ${at(end as number)}`;
  if (end === null) return `From ${at(start)}`;
  return `${at(start)} to ${at(end)}`;
}

/** A readable date such as "Mon 7 Dec 2026" from YYYY-MM-DD, without involving the device time zone. */
export function prettyDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-AU', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

/** 189002 gives "189,002". */
export const prettyCount = (n: number): string => n.toLocaleString('en-AU');

export const mapsLink = (lat: number, lon: number): string => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`;
