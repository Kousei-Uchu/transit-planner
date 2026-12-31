import { useCallback, useEffect, useMemo, useState } from 'react';
import { buildDataIndex, alertsForRoute, alertsForStop, dataRouteHash, parseDataRoute, sydneyNow, type DataRoute } from '@transit/app-core';
import { fetchAlerts } from '@transit/realtime';
import { AlertsView, type AlertsState } from './AlertsView';
import { OverviewView } from './OverviewView';
import { RoutePage, RoutesList } from './RouteViews';
import { StopPage, StopsList } from './StopViews';
import { TripView } from './TripView';
import { VehiclePage, VehiclesList } from './VehicleViews';
import { Link, buildLookup, resolveRoute, resolveStop, type Lookup, type When } from './common';
import { ALERTS_REFRESH_MS, ALERTS_URL } from './config';
import { loadTimetable } from '../lib/timetableLoader';

const TABS: { label: string; to: DataRoute; pages: DataRoute['page'][] }[] = [
  { label: 'Overview', to: { page: 'overview' }, pages: ['overview'] },
  { label: 'Stops', to: { page: 'stops', q: '' }, pages: ['stops', 'stop'] },
  { label: 'Routes', to: { page: 'routes', q: '' }, pages: ['routes', 'route', 'trip'] },
  { label: 'Vehicles', to: { page: 'vehicles', q: '' }, pages: ['vehicles', 'vehicle'] },
  { label: 'Alerts', to: { page: 'alerts', q: '' }, pages: ['alerts'] },
];

export function DataBrowser() {
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [loadError, setLoadError] = useState('');
  const [route, setRoute] = useState<DataRoute>(() => parseDataRoute(window.location.hash));
  const [when, setWhen] = useState<When>(() => sydneyNow());
  const [alerts, setAlerts] = useState<AlertsState>({ response: null, error: '' });

  useEffect(() => {
    const started = performance.now();
    loadTimetable()
      .then((tt) => { setLookup(buildLookup(buildDataIndex(tt))); document.title = `Transit data browser (loaded in ${Math.round(performance.now() - started)} ms)`; })
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(() => {
    const onHash = (): void => setRoute(parseDataRoute(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Alerts: one request with nothing about the person, then every 5 minutes while the page is visible.
  useEffect(() => {
    const url = ALERTS_URL;
    if (!url) return;
    let cancelled = false;
    const load = async (): Promise<void> => {
      if (document.hidden) return;
      try {
        const response = await fetchAlerts(url);
        if (!cancelled) setAlerts({ response, error: '' });
      } catch (e) {
        if (!cancelled) setAlerts((prev) => ({ response: prev.response, error: e instanceof Error ? e.message : String(e) }));
      }
    };
    void load();
    const timer = setInterval(() => void load(), ALERTS_REFRESH_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  /** Moves to a view. `replace` rewrites the current history entry (used while typing in a search box). */
  const go = useCallback((next: DataRoute, replace = false): void => {
    const hash = dataRouteHash(next);
    if (replace) { window.history.replaceState(null, '', hash); setRoute(next); } else window.location.hash = hash;
  }, []);

  const alertList = alerts.response?.alerts ?? [];
  const stopAlerts = useMemo(() => {
    if (!lookup || route.page !== 'stop') return [];
    const stop = resolveStop(lookup, route.id);
    return stop === undefined ? [] : alertsForStop(lookup.index, alertList, stop);
  }, [lookup, route, alertList]);
  const routeAlerts = useMemo(() => {
    if (!lookup || route.page !== 'route') return [];
    const r = resolveRoute(lookup, route.id);
    return r === undefined ? [] : alertsForRoute(lookup.index, alertList, r);
  }, [lookup, route, alertList]);

  return (
    <div className="data-app">
      <header>
        <h1>Transit data browser</h1>
        <nav aria-label="Sections">
          {TABS.map((t) => <Link key={t.label} to={t.to} className={t.pages.includes(route.page) ? 'on' : ''}>{t.label}{t.label === 'Alerts' && alertList.length ? ` (${alertList.length})` : ''}</Link>)}
          <a href="/" className="planner-link">Journey planner</a>
        </nav>
      </header>
      <main>
        {loadError ? <p className="error">{loadError}</p> : null}
        {!lookup && !loadError ? <p className="status">Loading the timetable…</p> : null}
        {lookup ? (
          route.page === 'overview' ? <OverviewView lookup={lookup} />
          : route.page === 'stops' ? <StopsList lookup={lookup} q={route.q} mode={route.mode} go={go} />
          : route.page === 'stop' ? <StopPage lookup={lookup} id={route.id} when={when} onWhen={setWhen} alerts={stopAlerts} alertsEnabled={Boolean(ALERTS_URL)} />
          : route.page === 'routes' ? <RoutesList lookup={lookup} q={route.q} mode={route.mode} go={go} />
          : route.page === 'route' ? <RoutePage lookup={lookup} id={route.id} when={when} onWhen={setWhen} alerts={routeAlerts} alertsEnabled={Boolean(ALERTS_URL)} />
          : route.page === 'trip' ? <TripView lookup={lookup} id={route.id} date={route.date} go={go} />
          : route.page === 'vehicles' ? <VehiclesList lookup={lookup} q={route.q} mode={route.mode} go={go} />
          : route.page === 'vehicle' ? <VehiclePage lookup={lookup} id={route.id} />
          : <AlertsView index={lookup.index} state={alerts} q={route.q} onQuery={(q) => go({ page: 'alerts', q }, true)} />
        ) : null}
      </main>
    </div>
  );
}
