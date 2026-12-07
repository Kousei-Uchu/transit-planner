import protobuf from 'protobufjs';
import type { AlertEffect, AlertEntity, LiveAlert } from '@transit/realtime';

/**
 * The parts of GTFS-realtime (gtfs-realtime.proto, v2.0) that service alerts need. Field numbers match the official
 * definition; test/fixtures/sample-alerts.pb was written with Google's official bindings (make-alerts-fixture.py), so the
 * decode test checks them. Unknown fields, including TfNSW's extensions, are skipped by the decoder.
 */
const SCHEMA = `
syntax = "proto2";
package transit_realtime;
message FeedMessage { required FeedHeader header = 1; repeated FeedEntity entity = 2; }
message FeedHeader { required string gtfs_realtime_version = 1; optional uint64 timestamp = 3; }
message FeedEntity { required string id = 1; optional bool is_deleted = 2; optional Alert alert = 5; }
message Alert {
  repeated TimeRange active_period = 1;
  repeated EntitySelector informed_entity = 5;
  optional int32 cause = 6;
  optional int32 effect = 7;
  optional TranslatedString url = 8;
  optional TranslatedString header_text = 10;
  optional TranslatedString description_text = 11;
}
message TimeRange { optional uint64 start = 1; optional uint64 end = 2; }
message EntitySelector {
  optional string agency_id = 1;
  optional string route_id = 2;
  optional int32 route_type = 3;
  optional TripDescriptor trip = 4;
  optional string stop_id = 5;
}
message TripDescriptor { optional string trip_id = 1; optional string start_time = 2; optional string start_date = 3; optional int32 schedule_relationship = 4; optional string route_id = 5; }
message TranslatedString { repeated Translation translation = 1; }
message Translation { required string text = 1; optional string language = 2; }
`;

const FeedMessage = protobuf.parse(SCHEMA).root.lookupType('transit_realtime.FeedMessage');

interface RawTranslated { translation?: { text?: string; language?: string }[] }
interface RawEntity {
  routeId?: string;
  routeType?: number;
  stopId?: string;
  agencyId?: string;
  trip?: { tripId?: string; startDate?: string; routeId?: string };
}
interface RawAlert {
  activePeriod?: { start?: number; end?: number }[];
  informedEntity?: RawEntity[];
  effect?: number;
  url?: RawTranslated;
  headerText?: RawTranslated;
  descriptionText?: RawTranslated;
}
interface RawFeed { header?: { timestamp?: number }; entity?: { id?: string; isDeleted?: boolean; alert?: RawAlert }[] }

export const MAX_HEADER_CHARS = 200;
export const MAX_DESCRIPTION_CHARS = 800;

const EFFECTS: Record<number, AlertEffect> = {
  1: 'no_service', 2: 'reduced_service', 3: 'significant_delays', 4: 'detour', 5: 'additional_service',
  6: 'modified_service', 7: 'other', 8: 'unknown', 9: 'stop_moved', 10: 'no_effect', 11: 'accessibility_issue',
};

export interface DecodeAlertStats {
  entities: number;
  alerts: number;
  /** Alerts dropped because no selector named a route, trip, stop or route type (agency-only or empty), so nothing could be matched. */
  unmatchable: number;
}

export interface DecodedAlerts {
  feedTimeMs?: number;
  alerts: LiveAlert[];
  stats: DecodeAlertStats;
}

/** English if there is one, otherwise the first translation. Control characters are removed and the text is cut at `max`. */
function pickText(value: RawTranslated | undefined, max: number): string | undefined {
  const all = (value?.translation ?? []).filter((t) => typeof t.text === 'string' && t.text.trim() !== '');
  const chosen = all.find((t) => (t.language ?? '').toLowerCase().startsWith('en')) ?? all[0];
  if (!chosen?.text) return undefined;
  // eslint-disable-next-line no-control-regex
  const text = chosen.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function safeUrl(value: RawTranslated | undefined): string | undefined {
  const text = pickText(value, 500);
  if (!text) return undefined;
  try {
    const parsed = new URL(text);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

function toEntity(raw: RawEntity): AlertEntity | undefined {
  const entity: AlertEntity = {};
  const tripId = raw.trip?.tripId;
  if (tripId) {
    // A named run is the most specific selector; a route id beside it adds nothing but a way to fail to match.
    entity.trip = tripId;
    if (raw.trip?.startDate) entity.tripStart = raw.trip.startDate;
  } else {
    const route = raw.routeId || raw.trip?.routeId;
    if (route) entity.route = route;
  }
  if (typeof raw.routeType === 'number') entity.routeType = raw.routeType;
  if (raw.stopId) entity.stop = raw.stopId;
  return Object.keys(entity).length > 0 ? entity : undefined;
}

export function decodeAlerts(bytes: Uint8Array): DecodedAlerts {
  const raw = FeedMessage.toObject(FeedMessage.decode(bytes), { longs: Number, enums: Number, defaults: false }) as RawFeed;
  const stats: DecodeAlertStats = { entities: raw.entity?.length ?? 0, alerts: 0, unmatchable: 0 };
  const alerts: LiveAlert[] = [];

  for (const entity of raw.entity ?? []) {
    const alert = entity.alert;
    if (entity.isDeleted || !alert || !entity.id) continue;
    const entities = (alert.informedEntity ?? []).map(toEntity).filter((e): e is AlertEntity => e !== undefined);
    if (entities.length === 0) { stats.unmatchable += 1; continue; }
    const header = pickText(alert.headerText, MAX_HEADER_CHARS) ?? pickText(alert.descriptionText, MAX_HEADER_CHARS);
    if (!header) continue;
    const description = pickText(alert.descriptionText, MAX_DESCRIPTION_CHARS);
    const url = safeUrl(alert.url);
    alerts.push({
      id: entity.id,
      effect: EFFECTS[alert.effect ?? 0] ?? 'unknown',
      header,
      ...(description && description !== header ? { description } : {}),
      ...(url ? { url } : {}),
      periods: (alert.activePeriod ?? []).map((p): [number | null, number | null] => [p.start ?? null, p.end ?? null]),
      entities,
    });
  }
  stats.alerts = alerts.length;
  return { feedTimeMs: raw.header?.timestamp ? raw.header.timestamp * 1000 : undefined, alerts, stats };
}
