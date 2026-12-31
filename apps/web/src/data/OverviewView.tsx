import { useMemo, useState } from 'react';
import { MODE_STYLE, overview } from '@transit/app-core';
import { Link, prettyCount, type Lookup } from './common';
import { ALERTS_URL, LIVE_URL, VEHICLES_URL } from './config';

/** Counts of everything in the compiled timetable, a lookup box for a trip id, and what live data is set up. */
export function OverviewView({ lookup }: { lookup: Lookup }) {
  const o = useMemo(() => overview(lookup.index), [lookup]);
  const [tripId, setTripId] = useState('');

  return (
    <section>
      <h2>What is in the timetable</h2>
      <div className="cards">
        {([['Stops', o.stops], ['Routes', o.routes], ['Patterns', o.patterns], ['Runs', o.trips], ['Service calendars', o.services]] as const).map(([label, value]) => (
          <div className="card" key={label}><strong>{prettyCount(value)}</strong><span>{label}</span></div>
        ))}
      </div>
      <p className="status">
        Compiled {o.generatedAt.replace('T', ' ').replace(/\.\d+Z$|Z$/, ' UTC')}.
        {o.coverage ? ` Service calendars cover ${o.coverage.from} to ${o.coverage.to}.` : ''} A pattern is one stopping sequence on a route; a run is one vehicle trip on it.
      </p>

      <h3>By mode</h3>
      <table className="grid">
        <thead><tr><th>Mode</th><th className="num">Routes</th><th className="num">Runs</th><th className="num">Stops served</th><th /></tr></thead>
        <tbody>
          {o.byMode.map((m) => (
            <tr key={m.mode}>
              <td><span className="chip" style={{ background: MODE_STYLE[m.mode].color }}>{MODE_STYLE[m.mode].label}</span></td>
              <td className="num">{prettyCount(m.routes)}</td>
              <td className="num">{prettyCount(m.trips)}</td>
              <td className="num">{prettyCount(m.stops)}</td>
              <td><Link to={{ page: 'routes', q: '', mode: m.mode }}>Routes</Link> · <Link to={{ page: 'stops', q: '', mode: m.mode }}>Stops</Link></td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3>By source feed</h3>
      <table className="grid">
        <thead><tr><th>Feed</th><th className="num">Stops</th><th className="num">Routes</th></tr></thead>
        <tbody>{o.byFeed.map((f) => <tr key={f.feed}><td>{f.feed}</td><td className="num">{prettyCount(f.stops)}</td><td className="num">{prettyCount(f.routes)}</td></tr>)}</tbody>
      </table>

      <h3>Look up a run by its trip id</h3>
      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); if (tripId.trim()) window.location.hash = `#/trip/${encodeURIComponent(tripId.trim())}`; }}>
        <input value={tripId} onChange={(e) => setTripId(e.target.value)} placeholder="for example sydneytrains:1234 or just 1234" aria-label="Trip id" />
        <button type="submit">Open</button>
      </form>
      <p className="status">Trip ids come from the live feeds and from the planner's journey details. The feed prefix is optional.</p>

      <h3>Live data</h3>
      <ul className="plain">
        <li>Delays and cancellations: {LIVE_URL ? <>on, through <code>{LIVE_URL}</code></> : 'off. Start the dev server with TFNSW_API_KEY set (it runs the proxy itself), or set VITE_LIVE_URL to a proxy address.'}</li>
        <li>Service alerts: {ALERTS_URL ? 'on' : 'off. It follows the delays address, or set VITE_ALERTS_URL.'}</li>
        <li>Live vehicles: {VEHICLES_URL ? <>on (<Link to={{ page: 'vehicles', q: '' }}>browse them</Link>)</> : 'off. It follows the delays address, or set VITE_VEHICLES_URL.'}</li>
      </ul>
      <p className="status">Schedule data is from Transport for NSW (CC BY). Everything on these pages except the live columns and alerts is the schedule.</p>
    </section>
  );
}
