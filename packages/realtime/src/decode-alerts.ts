import { ProtoReader } from './decode';
import type { AlertEffect, AlertEntity, LiveAlert } from './types';

/**
 * A small GTFS-realtime service-alerts decoder with no dependencies, so it runs inside JavaScriptCore in the iPhone app (v72).
 * The proxy decodes the same feed with protobufjs in apps/proxy/src/decode-alerts.ts; a test checks the two give the same
 * alerts on the same file, so the rules below (text choice, length limits, link check, selectors) copy that file's rules.
 * Field numbers are those of gtfs-realtime.proto v2.0. Unknown fields, including TfNSW's extensions, are skipped.
 */

export const ALERT_MAX_HEADER_CHARS = 200;
export const ALERT_MAX_DESCRIPTION_CHARS = 800;

const EFFECTS: Record<number, AlertEffect> = {
  1: 'no_service', 2: 'reduced_service', 3: 'significant_delays', 4: 'detour', 5: 'additional_service',
  6: 'modified_service', 7: 'other', 8: 'unknown', 9: 'stop_moved', 10: 'no_effect', 11: 'accessibility_issue',
};

export interface DecodedAlertsLite {
  feedTimeMs?: number;
  alerts: LiveAlert[];
  /** Entities read; alerts kept; alerts dropped because no selector named a route, trip, stop or route type. */
  stats: { entities: number; alerts: number; unmatchable: number };
}

interface Translation { text?: string; language?: string }

function readTranslated(r: ProtoReader): Translation[] {
  const out: Translation[] = [];
  for (let t = r.tag(); t; t = r.tag()) {
    if (t.field === 1 && t.wire === 2) {
      const m = r.message();
      const tr: Translation = {};
      for (let f = m.tag(); f; f = m.tag()) {
        if (f.field === 1 && f.wire === 2) tr.text = m.string();
        else if (f.field === 2 && f.wire === 2) tr.language = m.string();
        else m.skip(f.wire);
      }
      out.push(tr);
    } else r.skip(t.wire);
  }
  return out;
}

/** English if there is one, otherwise the first translation. Control characters are removed and the text is cut at `max`. */
export function pickAlertText(list: readonly Translation[] | undefined, max: number): string | undefined {
  const all = (list ?? []).filter((t) => typeof t.text === 'string' && t.text.trim() !== '');
  const chosen = all.find((t) => (t.language ?? '').toLowerCase().startsWith('en')) ?? all[0];
  if (!chosen?.text) return undefined;
  // eslint-disable-next-line no-control-regex
  const text = chosen.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * Only http and https addresses survive. Uses the platform's URL parser where there is one (Node, browsers), and otherwise
 * (JavaScriptCore has no URL) a strict pattern with the same normalising for ordinary links: scheme and host in lower case,
 * a "/" when there is no path. `useUrl` exists so a test can run the fallback where URL exists.
 */
export function safeWebUrl(text: string | undefined, useUrl = typeof URL === 'function'): string | undefined {
  if (!text) return undefined;
  if (useUrl) {
    try {
      const parsed = new URL(text);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : undefined;
    } catch {
      return undefined;
    }
  }
  const m = /^(https?):\/\/([a-z0-9.-]+(?::\d{1,5})?)([/?#][^\s]*)?$/i.exec(text.trim());
  if (!m) return undefined;
  const rest = m[3] ?? '/';
  return `${(m[1] as string).toLowerCase()}://${(m[2] as string).toLowerCase()}${rest.startsWith('/') ? rest : `/${rest}`}`;
}

interface RawSelector { routeId?: string; routeType?: number; stopId?: string; tripId?: string; tripStart?: string; tripRouteId?: string }

function readSelector(r: ProtoReader): RawSelector {
  const s: RawSelector = {};
  for (let t = r.tag(); t; t = r.tag()) {
    if (t.field === 2 && t.wire === 2) s.routeId = r.string();
    else if (t.field === 3 && t.wire === 0) s.routeType = r.int32();
    else if (t.field === 5 && t.wire === 2) s.stopId = r.string();
    else if (t.field === 4 && t.wire === 2) {
      const d = r.message();
      for (let f = d.tag(); f; f = d.tag()) {
        if (f.field === 1 && f.wire === 2) s.tripId = d.string();
        else if (f.field === 3 && f.wire === 2) s.tripStart = d.string();
        else if (f.field === 5 && f.wire === 2) s.tripRouteId = d.string();
        else d.skip(f.wire);
      }
    } else r.skip(t.wire);
  }
  return s;
}

function toEntity(raw: RawSelector): AlertEntity | undefined {
  const entity: AlertEntity = {};
  if (raw.tripId) {
    // A named run is the most specific selector; a route id beside it adds nothing but a way to fail to match.
    entity.trip = raw.tripId;
    if (raw.tripStart) entity.tripStart = raw.tripStart;
  } else {
    const route = raw.routeId || raw.tripRouteId;
    if (route) entity.route = route;
  }
  if (typeof raw.routeType === 'number') entity.routeType = raw.routeType;
  if (raw.stopId) entity.stop = raw.stopId;
  return Object.keys(entity).length > 0 ? entity : undefined;
}

function readAlert(r: ProtoReader, id: string): LiveAlert | 'unmatchable' | undefined {
  const periods: [number | null, number | null][] = [];
  const entities: AlertEntity[] = [];
  let effect = 0;
  let url: Translation[] | undefined;
  let header: Translation[] | undefined;
  let description: Translation[] | undefined;
  for (let t = r.tag(); t; t = r.tag()) {
    if (t.field === 1 && t.wire === 2) {
      const p = r.message();
      let start: number | null = null;
      let end: number | null = null;
      for (let f = p.tag(); f; f = p.tag()) {
        if (f.field === 1 && f.wire === 0) start = p.uint64();
        else if (f.field === 2 && f.wire === 0) end = p.uint64();
        else p.skip(f.wire);
      }
      periods.push([start, end]);
    } else if (t.field === 5 && t.wire === 2) {
      const e = toEntity(readSelector(r.message()));
      if (e) entities.push(e);
    } else if (t.field === 7 && t.wire === 0) effect = r.int32();
    else if (t.field === 8 && t.wire === 2) url = readTranslated(r.message());
    else if (t.field === 10 && t.wire === 2) header = readTranslated(r.message());
    else if (t.field === 11 && t.wire === 2) description = readTranslated(r.message());
    else r.skip(t.wire);
  }
  if (entities.length === 0) return 'unmatchable';
  const head = pickAlertText(header, ALERT_MAX_HEADER_CHARS) ?? pickAlertText(description, ALERT_MAX_HEADER_CHARS);
  if (!head) return undefined;
  const desc = pickAlertText(description, ALERT_MAX_DESCRIPTION_CHARS);
  const link = safeWebUrl(pickAlertText(url, 500));
  return {
    id,
    effect: EFFECTS[effect] ?? 'unknown',
    header: head,
    ...(desc && desc !== head ? { description: desc } : {}),
    ...(link ? { url: link } : {}),
    periods,
    entities,
  };
}

export function decodeAlertsLite(bytes: Uint8Array): DecodedAlertsLite {
  const root = new ProtoReader(bytes);
  const alerts: LiveAlert[] = [];
  const stats = { entities: 0, alerts: 0, unmatchable: 0 };
  let feedTimeMs: number | undefined;
  for (let t = root.tag(); t; t = root.tag()) {
    if (t.field === 1 && t.wire === 2) {
      const header = root.message();
      for (let h = header.tag(); h; h = header.tag()) {
        if (h.field === 3 && h.wire === 0) { const ts = header.uint64(); if (ts) feedTimeMs = ts * 1000; } else header.skip(h.wire);
      }
    } else if (t.field === 2 && t.wire === 2) {
      stats.entities += 1;
      const entity = root.message();
      let id = '';
      let deleted = false;
      let alert: ProtoReader | undefined;
      for (let e = entity.tag(); e; e = entity.tag()) {
        if (e.field === 1 && e.wire === 2) id = entity.string();
        else if (e.field === 2 && e.wire === 0) deleted = entity.bool();
        else if (e.field === 5 && e.wire === 2) alert = entity.message();
        else entity.skip(e.wire);
      }
      if (deleted || !alert || !id) continue;
      const read = readAlert(alert, id);
      if (read === 'unmatchable') stats.unmatchable += 1;
      else if (read) alerts.push(read);
    } else root.skip(t.wire);
  }
  stats.alerts = alerts.length;
  return { ...(feedTimeMs !== undefined ? { feedTimeMs } : {}), alerts, stats };
}
