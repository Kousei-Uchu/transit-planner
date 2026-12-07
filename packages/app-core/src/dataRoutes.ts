/**
 * Addresses inside the data browser page. They live in the URL hash so a view can be bookmarked or shared without a server:
 *   #/overview
 *   #/stops?q=central&mode=rail      #/stop/sydneytrains%3A10101
 *   #/routes?q=t1&mode=rail          #/route/sydneytrains%3AT1
 *   #/trip/sydneytrains%3A1234?date=2026-12-07
 *   #/alerts?q=trackwork
 *   #/vehicles?q=waratah&mode=rail      #/vehicle/<realtime trip id>
 * Pure functions, no DOM, so the page and the tests share one definition.
 */
import type { TransitMode } from '@transit/engine';
import { MODE_ORDER } from './modes';

export type DataRoute =
  | { page: 'overview' }
  | { page: 'stops'; q: string; mode?: TransitMode }
  | { page: 'stop'; id: string }
  | { page: 'routes'; q: string; mode?: TransitMode }
  | { page: 'route'; id: string }
  | { page: 'trip'; id: string; date?: string }
  | { page: 'alerts'; q: string }
  | { page: 'vehicles'; q: string; mode?: TransitMode }
  | { page: 'vehicle'; id: string };

const isMode = (value: string | null): value is TransitMode => value !== null && (MODE_ORDER as string[]).includes(value);
const isDate = (value: string | null): value is string => value !== null && /^\d{4}-\d{2}-\d{2}$/.test(value);

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** Reads a hash such as "#/stop/abc". Anything unknown or empty is the overview. */
export function parseDataRoute(hash: string): DataRoute {
  const body = hash.replace(/^#\/?/, '');
  const [path = '', query = ''] = body.split('?', 2);
  const params = new URLSearchParams(query);
  const [page = '', ...rest] = path.split('/');
  const id = decode(rest.join('/'));
  const q = params.get('q') ?? '';
  const mode = params.get('mode');
  switch (page) {
    case 'stops': return { page: 'stops', q, ...(isMode(mode) ? { mode } : {}) };
    case 'routes': return { page: 'routes', q, ...(isMode(mode) ? { mode } : {}) };
    case 'stop': return id ? { page: 'stop', id } : { page: 'stops', q: '' };
    case 'route': return id ? { page: 'route', id } : { page: 'routes', q: '' };
    case 'trip': {
      const date = params.get('date');
      return id ? { page: 'trip', id, ...(isDate(date) ? { date } : {}) } : { page: 'overview' };
    }
    case 'alerts': return { page: 'alerts', q };
    case 'vehicles': return { page: 'vehicles', q, ...(isMode(mode) ? { mode } : {}) };
    case 'vehicle': return id ? { page: 'vehicle', id } : { page: 'vehicles', q: '' };
    default: return { page: 'overview' };
  }
}

/** The hash for a route, the inverse of parseDataRoute. */
export function dataRouteHash(route: DataRoute): string {
  const query = (pairs: [string, string | undefined][]): string => {
    const params = new URLSearchParams();
    for (const [key, value] of pairs) if (value) params.set(key, value);
    const text = params.toString();
    return text ? `?${text}` : '';
  };
  switch (route.page) {
    case 'overview': return '#/overview';
    case 'stops': return `#/stops${query([['q', route.q], ['mode', route.mode]])}`;
    case 'routes': return `#/routes${query([['q', route.q], ['mode', route.mode]])}`;
    case 'stop': return `#/stop/${encodeURIComponent(route.id)}`;
    case 'route': return `#/route/${encodeURIComponent(route.id)}`;
    case 'trip': return `#/trip/${encodeURIComponent(route.id)}${query([['date', route.date]])}`;
    case 'alerts': return `#/alerts${query([['q', route.q]])}`;
    case 'vehicles': return `#/vehicles${query([['q', route.q], ['mode', route.mode]])}`;
    case 'vehicle': return `#/vehicle/${encodeURIComponent(route.id)}`;
  }
}
