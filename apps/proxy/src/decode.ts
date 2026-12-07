import protobuf from 'protobufjs';
import type { LiveStop, LiveStopFlag, LiveTrip } from '@transit/realtime';

/**
 * Just the parts of GTFS-realtime (gtfs-realtime.proto, v2.0) that trip updates need. Field numbers match the official
 * definition; unknown fields (including TfNSW's extensions) are skipped by the decoder. test/fixtures/sample-trip-updates.pb
 * was written with Google's official bindings, so the decode test checks these numbers against the real thing.
 */
const SCHEMA = `
syntax = "proto2";
package transit_realtime;
message FeedMessage { required FeedHeader header = 1; repeated FeedEntity entity = 2; }
message FeedHeader { required string gtfs_realtime_version = 1; optional uint64 timestamp = 3; }
message FeedEntity { required string id = 1; optional bool is_deleted = 2; optional TripUpdate trip_update = 3; }
message TripUpdate {
  required TripDescriptor trip = 1;
  repeated StopTimeUpdate stop_time_update = 2;
  optional uint64 timestamp = 4;
  optional int32 delay = 5;
}
message TripDescriptor {
  optional string trip_id = 1;
  optional string start_time = 2;
  optional string start_date = 3;
  optional int32 schedule_relationship = 4;
  optional string route_id = 5;
}
message StopTimeUpdate {
  optional uint32 stop_sequence = 1;
  optional StopTimeEvent arrival = 2;
  optional StopTimeEvent departure = 3;
  optional string stop_id = 4;
  optional int32 schedule_relationship = 5;
}
message StopTimeEvent { optional int32 delay = 1; optional int64 time = 2; optional int32 uncertainty = 3; }
`;

const FeedMessage = protobuf.parse(SCHEMA).root.lookupType('transit_realtime.FeedMessage');

interface RawEvent { delay?: number }
interface RawStop { stopId?: string; arrival?: RawEvent; departure?: RawEvent; scheduleRelationship?: number }
interface RawTripUpdate {
  trip?: { tripId?: string; startDate?: string; scheduleRelationship?: number };
  stopTimeUpdate?: RawStop[];
  delay?: number;
}
interface RawFeed {
  header?: { timestamp?: number };
  entity?: { isDeleted?: boolean; tripUpdate?: RawTripUpdate }[];
}

export interface DecodeStats {
  entities: number;
  trips: number;
  cancelled: number;
  /** Stop updates that gave only an absolute time, which cannot be turned into a delay without the schedule. */
  timeOnlyUpdates: number;
  /** Trip ids that appeared more than once (the later one wins). */
  duplicates: number;
}

export interface DecodedFeed {
  /** Header timestamp in ms since the Unix epoch, or undefined if the feed had none. */
  feedTimeMs?: number;
  trips: Map<string, LiveTrip>;
  stats: DecodeStats;
}

const CANCELED = 3;
const DELETED = 7;

export function decodeTripUpdates(bytes: Uint8Array): DecodedFeed {
  const raw = FeedMessage.toObject(FeedMessage.decode(bytes), { longs: Number, enums: Number, defaults: false }) as RawFeed;
  const trips = new Map<string, LiveTrip>();
  const stats: DecodeStats = { entities: raw.entity?.length ?? 0, trips: 0, cancelled: 0, timeOnlyUpdates: 0, duplicates: 0 };

  for (const entity of raw.entity ?? []) {
    const update = entity.tripUpdate;
    const id = update?.trip?.tripId;
    if (entity.isDeleted || !update || !id) continue;

    const relationship = update.trip?.scheduleRelationship;
    const stops: LiveStop[] = [];
    for (const stop of update.stopTimeUpdate ?? []) {
      if (!stop.stopId) continue;
      const arrival = stop.arrival?.delay ?? null;
      const departure = stop.departure?.delay ?? null;
      if (arrival === null && departure === null && (stop.arrival || stop.departure)) stats.timeOnlyUpdates += 1;
      const flag: LiveStopFlag = stop.scheduleRelationship === 1 ? 1 : stop.scheduleRelationship === 2 ? 2 : 0;
      stops.push([stop.stopId, arrival, departure, flag]);
    }

    const trip: LiveTrip = { stops };
    if (update.trip?.startDate) trip.start = update.trip.startDate;
    if (relationship === CANCELED || relationship === DELETED) {
      trip.cancelled = true;
      stats.cancelled += 1;
    }
    if (typeof update.delay === 'number') trip.delay = update.delay;

    if (trips.has(id)) stats.duplicates += 1;
    trips.set(id, trip);
  }
  stats.trips = trips.size;
  return { feedTimeMs: raw.header?.timestamp ? raw.header.timestamp * 1000 : undefined, trips, stats };
}
