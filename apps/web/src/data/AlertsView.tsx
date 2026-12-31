import { useMemo, useState } from 'react';
import { alertTargets, type DataIndex } from '@transit/app-core';
import { effectLabel, effectSeverity, safeAlertUrl, type AlertsResponse, type LiveAlert } from '@transit/realtime';
import { Empty, Link, formatPeriod } from './common';
import { ALERTS_URL } from './config';

export interface AlertsState { response: AlertsResponse | null; error: string }

/** One alert, with the stops, routes and runs it names as links. Text is shown as text, never as HTML. */
export function AlertItem({ index, alert, open = false }: { index: DataIndex; alert: LiveAlert; open?: boolean }) {
  const targets = useMemo(() => alertTargets(index, alert), [index, alert]);
  const url = safeAlertUrl(alert.url);
  return (
    <details className={`alert ${effectSeverity(alert.effect)}`} open={open}>
      <summary><strong>{effectLabel(alert.effect)}</strong> {alert.header}</summary>
      <p className="status">{alert.periods.length === 0 ? 'Always active' : alert.periods.map(formatPeriod).join('; ')}</p>
      {alert.description ? <p className="alert-text">{alert.description}</p> : null}
      {url ? <p><a href={url} target="_blank" rel="noopener noreferrer">More information</a></p> : null}
      {targets.routes.length > 0 ? (
        <p>Routes: {targets.routes.map((r) => <Link key={r.route} to={{ page: 'route', id: r.id }} className="tag">{r.shortName || r.longName}</Link>)}</p>
      ) : null}
      {targets.stops.length > 0 ? (
        <p>Stops: {targets.stops.slice(0, 12).map((s) => <Link key={s.stop} to={{ page: 'stop', id: s.id }} className="tag">{s.name}</Link>)}{targets.stops.length > 12 ? ` and ${targets.stops.length - 12} more` : ''}</p>
      ) : null}
      {targets.trips.length > 0 ? (
        <p>Runs: {targets.trips.slice(0, 6).map((t) => <Link key={t} to={{ page: 'trip', id: t }} className="tag">{t}</Link>)}</p>
      ) : null}
      <p className="status">Alert id {alert.id}</p>
    </details>
  );
}

export function AlertsView({ index, state, q, onQuery }: { index: DataIndex; state: AlertsState; q: string; onQuery: (q: string) => void }) {
  const [effect, setEffect] = useState('');
  const { response, error } = state;

  const effects = useMemo(() => [...new Set((response?.alerts ?? []).map((a) => a.effect))].sort(), [response]);
  const shown = useMemo(() => {
    const text = q.trim().toLowerCase();
    return (response?.alerts ?? []).filter((a) => (!effect || a.effect === effect) && (!text || `${a.header} ${a.description ?? ''} ${a.id}`.toLowerCase().includes(text)));
  }, [response, q, effect]);

  if (!ALERTS_URL) {
    return <section><h2>Service alerts</h2><Empty>Alerts are not set up. Set VITE_LIVE_URL (or VITE_ALERTS_URL) to the proxy address, then reload.</Empty></section>;
  }
  return (
    <section>
      <h2>Service alerts</h2>
      <div className="filters">
        <input value={q} onChange={(e) => onQuery(e.target.value)} placeholder="Search alerts" aria-label="Search alerts" />
        <select value={effect} onChange={(e) => setEffect(e.target.value)} aria-label="Effect">
          <option value="">Any effect</option>
          {effects.map((e) => <option key={e} value={e}>{effectLabel(e)}</option>)}
        </select>
      </div>
      {error ? <p className="status error">{error}</p> : null}
      {!response && !error ? <p className="status">Loading alerts…</p> : null}
      {response ? (
        <p className="status">
          {shown.length} of {response.alerts.length} alert{response.alerts.length === 1 ? '' : 's'}.
          {response.truncated ? ' The proxy sent only the most serious ones.' : ''}
          {response.feed.ok ? '' : ` The alerts feed reported a problem${response.feed.error ? `: ${response.feed.error}` : ''}.`}
          {response.feed.stale ? ' The feed data is stale.' : ''}
        </p>
      ) : null}
      {response && shown.length === 0 ? <Empty>No alerts match.</Empty> : null}
      <div className="alert-list">{shown.map((a) => <AlertItem key={a.id} index={index} alert={a} />)}</div>
    </section>
  );
}

/** A short list of alerts for the top of a stop or route page. */
export function AlertsHere({ index, alerts, enabled }: { index: DataIndex; alerts: readonly LiveAlert[]; enabled: boolean }) {
  if (!enabled || alerts.length === 0) return null;
  return (
    <div className="alert-list">
      <h3>Alerts</h3>
      {alerts.map((a) => <AlertItem key={a.id} index={index} alert={a} />)}
    </div>
  );
}
