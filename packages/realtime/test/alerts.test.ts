import { describe, expect, it } from 'vitest';
import type { Journey, Place, TransitLeg, WalkLeg } from '@transit/engine';
import {
  alertsForAll, alertsForJourney, alertsUrlFromLiveUrl, effectSeverity, fetchAlerts, journeyAlertNote, modeOfRouteType, safeAlertUrl, sydneyDayStartSec,
} from '../src';
import type { AlertsResponse, LiveAlert } from '../src';

const DATE = '2026-12-07';
const DAY = sydneyDayStartSec(DATE); // 00:00 Sydney
const place = (id: string): Place => ({ name: id, lat: 0, lon: 0, stopId: `f:${id}` });

function transit(tripId: string, stopIds: string[], depart: number, arrive: number, routeId = 'R1', mode: TransitLeg['mode'] = 'rail'): TransitLeg {
  return {
    kind: 'transit', routeId: `f:${routeId}`, routeShortName: routeId, mode, tripId: `f:${tripId}`, patternIndex: 0,
    from: place(stopIds[0] as string), to: place(stopIds[stopIds.length - 1] as string),
    departSec: depart, arriveSec: arrive, stops: stopIds.map(place), status: 'scheduled',
  };
}
function walk(depart: number, arrive: number): WalkLeg {
  return {
    kind: 'walk', from: place('x'), to: place('y'), departSec: depart, arriveSec: arrive, distanceM: 100, status: 'scheduled',
    estimate: { distanceM: 100, optimisticSec: 0, expectedSec: arrive - depart, conservativeSec: 0, confidence: 0.3 },
  };
}
function journey(legs: Journey['legs']): Journey {
  const first = legs[0]!; const last = legs[legs.length - 1]!;
  return {
    legs, departSec: first.departSec, arriveSec: last.arriveSec, durationSec: last.arriveSec - first.departSec, transfers: 0, walkSec: 0, walkM: 0, status: 'scheduled',
    arrivalRange: { optimisticSec: last.arriveSec, expectedSec: last.arriveSec, conservativeSec: last.arriveSec },
  };
}
const alert = (id: string, extra: Partial<LiveAlert> = {}): LiveAlert => ({ id, effect: 'detour', header: id, periods: [], entities: [{ route: 'R1' }], ...extra });

// 10:00 to 10:30 on R1 through b and c.
const tenAm = 36000;
const j = journey([walk(tenAm - 300, tenAm), transit('T1', ['a', 'b', 'c', 'd'], tenAm, tenAm + 1800)]);

describe('sydneyDayStartSec', () => {
  it('is 00:00 Sydney time, summer and winter', () => {
    expect(sydneyDayStartSec('2026-12-07')).toBe(Date.UTC(2026, 11, 6, 13, 0, 0) / 1000); // UTC+11
    expect(sydneyDayStartSec('20260701')).toBe(Date.UTC(2026, 5, 30, 14, 0, 0) / 1000); // UTC+10
  });
  it('gets the two daylight-saving change days right', () => {
    expect(sydneyDayStartSec('2026-10-04')).toBe(Date.UTC(2026, 9, 3, 14, 0, 0) / 1000); // clocks go forward at 2 am, midnight is still +10
    expect(sydneyDayStartSec('2026-04-05')).toBe(Date.UTC(2026, 3, 4, 13, 0, 0) / 1000); // clocks go back at 3 am, midnight is still +11
  });
});

describe('alertsForJourney: what matches', () => {
  it('matches the route of a leg, ignoring the feed prefix', () => {
    const out = alertsForJourney(j, [alert('a'), alert('other', { entities: [{ route: 'R9' }] })], DATE);
    expect(out.matched.map((m) => [m.alert.id, m.reason, m.legIndexes])).toEqual([['a', 'route', [1]]]);
    expect(out.severity).toBe('warn');
  });

  it('matches an exact run, and only on its service date', () => {
    const ok = alert('t', { entities: [{ trip: 'T1', tripStart: '20261207' }] });
    const wrongDay = alert('d', { entities: [{ trip: 'T1', tripStart: '20261208' }] });
    const noDate = alert('n', { entities: [{ trip: 'T1' }] });
    const other = alert('o', { entities: [{ trip: 'T2' }] });
    expect(alertsForJourney(j, [ok, wrongDay, noDate, other], DATE).matched.map((m) => m.alert.id).sort()).toEqual(['n', 't']);
    expect(alertsForJourney(j, [ok], '20261207').matched[0]?.reason).toBe('trip');
  });

  it('matches boarding and alighting stops, and passing stops only for no service or detour', () => {
    const stop = (id: string, stopId: string, effect: LiveAlert['effect']) => alert(id, { effect, entities: [{ stop: stopId }] });
    const found = (alerts: LiveAlert[]) => alertsForJourney(j, alerts, DATE).matched.map((m) => m.alert.id);
    expect(found([stop('board', 'a', 'accessibility_issue'), stop('alight', 'd', 'accessibility_issue')])).toEqual(['board', 'alight']);
    expect(found([stop('pass-lift', 'b', 'accessibility_issue'), stop('pass-closed', 'c', 'no_service'), stop('pass-detour', 'b', 'detour')])).toEqual(['pass-closed', 'pass-detour']);
    expect(found([stop('elsewhere', 'zzz', 'no_service')])).toEqual([]);
  });

  it('matches an alert that names the parent station of a stop', () => {
    // TfNSW alerts name stations (for example 200060 for Central) while the legs carry platform ids, so the leg's stop carries its parent.
    const platform = (id: string, parent?: string): Place => ({ name: id, lat: 0, lon: 0, stopId: `f:${id}`, ...(parent ? { parentStopId: `f:${parent}` } : {}) });
    const leg: TransitLeg = {
      ...transit('T1', ['p1', 'p2', 'p3', 'p4'], DAY + 8 * 3600, DAY + 9 * 3600),
      stops: [platform('p1', 'STN1'), platform('p2', 'STN2'), platform('p3', 'STN3'), platform('p4', 'STN4')],
    };
    const jp = journey([leg]);
    const stop = (id: string, stopId: string, effect: LiveAlert['effect']) => alert(id, { effect, entities: [{ stop: stopId }] });
    const found = (alerts: LiveAlert[]) => alertsForJourney(jp, alerts, DATE).matched.map((m) => m.alert.id);
    expect(found([stop('board-station', 'STN1', 'accessibility_issue'), stop('alight-station', 'STN4', 'accessibility_issue')])).toEqual(['board-station', 'alight-station']);
    // the platform id itself still matches
    expect(found([stop('platform', 'p1', 'accessibility_issue')])).toEqual(['platform']);
    // a station the vehicle only passes follows the existing rule: closed or detoured only
    expect(found([stop('pass-lift', 'STN2', 'accessibility_issue'), stop('pass-closed', 'STN3', 'no_service')])).toEqual(['pass-closed']);
    expect(found([stop('other-station', 'STN9', 'no_service')])).toEqual([]);
  });

  it('needs every part of a selector to match', () => {
    expect(alertsForJourney(j, [alert('both', { entities: [{ route: 'R1', stop: 'a' }] })], DATE).matched).toHaveLength(1);
    expect(alertsForJourney(j, [alert('wrong-route', { entities: [{ route: 'R2', stop: 'a' }] })], DATE).matched).toHaveLength(0);
    expect(alertsForJourney(j, [alert('wrong-stop', { entities: [{ route: 'R1', stop: 'zzz' }] })], DATE).matched).toHaveLength(0);
  });

  it('matches a whole mode by route type, basic or extended', () => {
    const rail = alert('rail', { entities: [{ routeType: 2 }] });
    const railExt = alert('rail-ext', { entities: [{ routeType: 102 }] });
    const bus = alert('bus', { entities: [{ routeType: 700 }] });
    const out = alertsForJourney(j, [rail, railExt, bus], DATE);
    expect(out.matched.map((m) => [m.alert.id, m.reason])).toEqual([['rail', 'mode'], ['rail-ext', 'mode']]);
  });

  it('uses any one of several selectors', () => {
    expect(alertsForJourney(j, [alert('multi', { entities: [{ route: 'R9' }, { stop: 'd' }] })], DATE).matched).toHaveLength(1);
  });

  it('never matches walking legs, empty selectors or other days', () => {
    const walkOnly = journey([walk(tenAm, tenAm + 600)]);
    expect(alertsForJourney(walkOnly, [alert('a'), alert('s', { entities: [{ stop: 'x' }] })], DATE).matched).toEqual([]);
    expect(alertsForJourney(j, [alert('empty', { entities: [{}] })], DATE).matched).toEqual([]);
    expect(alertsForJourney(j, [], DATE).severity).toBe('none');
  });
});

describe('alertsForJourney: when', () => {
  const at = (hour: number, minute = 0) => DAY + hour * 3600 + minute * 60;

  it('needs the alert to be active while the leg runs', () => {
    const during = alert('during', { periods: [[at(10, 10), at(11)]] });
    const before = alert('before', { periods: [[at(8), at(9, 59)]] });
    const after = alert('after', { periods: [[at(10, 31), at(12)]] });
    const openEnded = alert('open', { periods: [[at(9), null]] });
    const openStart = alert('open-start', { periods: [[null, at(10, 5)]] });
    const either = alert('second-period', { periods: [[at(1), at(2)], [at(10, 20), at(10, 25)]] });
    expect(alertsForJourney(j, [during, before, after, openEnded, openStart, either], DATE).matched.map((m) => m.alert.id).sort())
      .toEqual(['during', 'open', 'open-start', 'second-period']);
  });

  it('uses live times when the leg has them', () => {
    const late = alert('late', { periods: [[at(11), at(12)]] });
    expect(alertsForJourney(j, [late], DATE).matched).toHaveLength(0);
    const delayed = journey([{ ...(j.legs[1] as TransitLeg), live: { departSec: tenAm + 3600, arriveSec: tenAm + 5400, departDelaySec: 3600, arriveDelaySec: 3600, cancelled: false, boardingSkipped: false, alightingSkipped: false, estimated: false, fetchedAtMs: 0 } }]);
    expect(alertsForJourney(delayed, [late], DATE).matched).toHaveLength(1);
  });
});

describe('alertsForJourney: order and summary', () => {
  const two = journey([transit('T1', ['a', 'b'], tenAm, tenAm + 600), walk(tenAm + 600, tenAm + 900), transit('T2', ['c', 'd'], tenAm + 1200, tenAm + 1800, 'R1')]);

  it('lists an alert once and says which legs it touches', () => {
    const out = alertsForJourney(two, [alert('both-legs')], DATE);
    expect(out.matched).toHaveLength(1);
    expect(out.matched[0]?.legIndexes).toEqual([0, 2]);
  });

  it('puts the most serious first, then the most specific, then feed order', () => {
    const info = alert('info', { effect: 'other' });
    const warnRoute = alert('warn-route', { effect: 'detour' });
    const warnTrip = alert('warn-trip', { effect: 'detour', entities: [{ trip: 'T1' }] });
    const bad = alert('bad', { effect: 'no_service', entities: [{ routeType: 2 }] });
    const out = alertsForJourney(two, [info, warnRoute, warnTrip, bad], DATE);
    expect(out.matched.map((m) => m.alert.id)).toEqual(['bad', 'warn-trip', 'warn-route', 'info']);
    expect(out.severity).toBe('bad');
  });

  it('summarises for a journey card', () => {
    expect(journeyAlertNote(alertsForJourney(j, [], DATE))).toBeUndefined();
    expect(journeyAlertNote(alertsForJourney(j, [alert('a')], DATE))).toBe('1 service alert');
    expect(journeyAlertNote(alertsForJourney(j, [alert('a'), alert('b', { effect: 'other' })], DATE))).toBe('2 service alerts');
    expect(journeyAlertNote(alertsForJourney(j, [alert('a', { effect: 'no_service' })], DATE))).toBe('1 service alert (no service)');
    expect(journeyAlertNote(alertsForJourney(j, [alert('a', { effect: 'no_service' }), alert('b')], DATE))).toBe('2 service alerts (1 with no service)');
  });

  it('alertsForAll copes with no response', () => {
    expect(alertsForAll([j, j], null, DATE).map((a) => a.severity)).toEqual(['none', 'none']);
    const response: AlertsResponse = { v: 1, fetchedAtMs: 0, feed: { ok: true }, alerts: [alert('a')] };
    expect(alertsForAll([j, journey([walk(0, 60)])], response, DATE).map((a) => a.matched.length)).toEqual([1, 0]);
  });
});

describe('helpers', () => {
  it('maps route types', () => {
    expect([0, 1, 2, 3, 4, 900, 401, 105, 714, 1200, 5, 12].map(modeOfRouteType)).toEqual(['tram', 'metro', 'rail', 'bus', 'ferry', 'tram', 'metro', 'rail', 'bus', 'ferry', undefined, undefined]);
  });
  it('rates effects', () => {
    expect(effectSeverity('no_service')).toBe('bad');
    expect(effectSeverity('detour')).toBe('warn');
    expect(effectSeverity('no_effect')).toBe('info');
  });
  it('allows only web links', () => {
    expect(safeAlertUrl('https://transport.nsw.gov.au/x')).toBe('https://transport.nsw.gov.au/x');
    expect(safeAlertUrl('http://example.com')).toBe('http://example.com/');
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'transport.nsw.gov.au', '', undefined]) expect(safeAlertUrl(bad)).toBeUndefined();
  });
  it('finds the alerts address from the delays address', () => {
    expect(alertsUrlFromLiveUrl('https://p.vercel.app/api/delays')).toBe('https://p.vercel.app/api/alerts');
    expect(alertsUrlFromLiveUrl('https://p.vercel.app/api/delays/?x=1')).toBe('https://p.vercel.app/api/alerts');
    expect(alertsUrlFromLiveUrl('https://p.vercel.app/other')).toBeUndefined();
    expect(alertsUrlFromLiveUrl(undefined)).toBeUndefined();
    expect(alertsUrlFromLiveUrl('not a url')).toBeUndefined();
  });
});

describe('fetchAlerts', () => {
  const okBody: AlertsResponse = { v: 1, fetchedAtMs: 5, feed: { ok: true }, alerts: [] };
  const respond = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  it('returns a good response', async () => {
    expect(await fetchAlerts('https://p/api/alerts', { fetchImpl: respond(okBody) })).toEqual(okBody);
  });
  it('sends no query string and no body', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const spy = (async (url: string, init: RequestInit) => { seen = { url, init }; return new Response(JSON.stringify(okBody)); }) as unknown as typeof fetch;
    await fetchAlerts('https://p/api/alerts', { fetchImpl: spy });
    expect(seen?.url).toBe('https://p/api/alerts');
    expect(seen?.init.body).toBeUndefined();
  });
  it('throws on HTTP errors and on the wrong shape', async () => {
    await expect(fetchAlerts('https://p', { fetchImpl: respond({}, 502) })).rejects.toThrow(/502/);
    await expect(fetchAlerts('https://p', { fetchImpl: respond({ v: 2, alerts: [] }) })).rejects.toThrow(/expected format/);
    await expect(fetchAlerts('https://p', { fetchImpl: respond({ v: 1, alerts: 'x', feed: {} }) })).rejects.toThrow(/expected format/);
  });
});
