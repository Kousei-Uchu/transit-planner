import protobuf from 'protobufjs';
import type { LiveCarriage, LiveVehicle, ToiletKind } from '@transit/realtime';
import { occupancyLevel } from '@transit/realtime';

/**
 * Just the parts of GTFS-realtime (v2.0) and TfNSW's 1007 extensions that vehicle positions need. Field numbers are from
 * TfNSW's `gtfs-realtime_1007_extension.proto` (open data portal, read 7 December 2026): extensions are declared as ordinary
 * fields here (wire-identical). Everything is optional, so a vehicle missing a field never makes the whole feed fail.
 * Enums are plain integers so a value TfNSW adds later is carried, not rejected.
 */
const SCHEMA = `
syntax = "proto2";
package transit_realtime;
message FeedMessage { optional FeedHeader header = 1; repeated FeedEntity entity = 2; }
message FeedHeader { optional uint64 timestamp = 3; }
message FeedEntity { optional string id = 1; optional bool is_deleted = 2; optional VehiclePosition vehicle = 4; }
message VehiclePosition {
  optional TripDescriptor trip = 1;
  optional Position position = 2;
  optional uint32 current_stop_sequence = 3;
  optional int32 current_status = 4;
  optional int32 congestion_level = 6;
  optional string stop_id = 7;
  optional uint64 timestamp = 5;
  optional VehicleDescriptor vehicle = 8;
  optional int32 occupancy_status = 9;
  repeated CarriageDescriptor consist = 1007;
}
message TripDescriptor { optional string trip_id = 1; optional string start_date = 3; optional int32 schedule_relationship = 4; optional string route_id = 5; }
message Position { optional float latitude = 1; optional float longitude = 2; optional float bearing = 3; optional float speed = 5; optional int32 track_direction = 1007; }
message VehicleDescriptor { optional string id = 1; optional string label = 2; optional TfnswVehicleDescriptor tfnsw_vehicle_descriptor = 1007; }
message TfnswVehicleDescriptor { optional bool air_conditioned = 1; optional int32 wheelchair_accessible = 2; optional string vehicle_model = 3; optional bool performing_prior_trip = 4; optional int32 special_vehicle_attributes = 5; }
message CarriageDescriptor {
  optional string name = 1;
  optional int32 position_in_consist = 2;
  optional int32 occupancy_status = 3;
  optional bool quiet_carriage = 4;
  optional int32 toilet = 5;
  optional bool luggage_rack = 6;
}
`;

const FeedMessage = protobuf.parse(SCHEMA).root.lookupType('transit_realtime.FeedMessage');

interface RawCarriage { name?: string; positionInConsist?: number; occupancyStatus?: number; quietCarriage?: boolean; toilet?: number; luggageRack?: number | boolean }
export interface RawVehicle {
  trip?: { tripId?: string; startDate?: string; scheduleRelationship?: number; routeId?: string };
  currentStopSequence?: number;
  currentStatus?: number;
  congestionLevel?: number;
  position?: { latitude?: number; longitude?: number; bearing?: number; speed?: number; trackDirection?: number };
  stopId?: string;
  timestamp?: number;
  vehicle?: { id?: string; label?: string; tfnswVehicleDescriptor?: { airConditioned?: boolean; wheelchairAccessible?: number; vehicleModel?: string; performingPriorTrip?: boolean; specialVehicleAttributes?: number } };
  occupancyStatus?: number;
  consist?: RawCarriage[];
}
export interface RawEntity { id?: string; isDeleted?: boolean; vehicle?: RawVehicle }
export interface RawFeed { header?: { timestamp?: number }; entity?: RawEntity[] }

export const MAX_CARRIAGES = 20;

export interface DecodedVehicles {
  /** Header timestamp in ms since the Unix epoch, or undefined if the feed had none. */
  feedTimeMs?: number;
  /** By trip id. When two vehicles name the same trip the later entry wins. */
  vehicles: Map<string, LiveVehicle>;
  stats: { entities: number; vehicles: number; noTripId: number; duplicates: number };
  /** Every entity exactly as decoded from the protobuf (field names camelCased, enums as numbers), including ones the app drops. Fields outside the schema above are not kept. */
  raw: RawFeed;
  /** The feed bytes as received, for the schema-free raw=wire view. */
  bytes: Uint8Array;
}

/** VehicleStopStatus from the GTFS-realtime spec (RTTA Technical Document v3.7, section 3.4). */
const STOP_STATUS: Record<number, 'incoming' | 'stopped' | 'in_transit'> = { 0: 'incoming', 1: 'stopped', 2: 'in_transit' };
const TOILET: Record<number, ToiletKind> = { 0: 'none', 1: 'normal', 2: 'accessible' };
/** Positions are float32 in the feed; five decimals (about 1 m) is all the precision there is. */
const round = (n: number) => Math.round(n * 1e5) / 1e5;

function carriage(raw: RawCarriage, index: number): LiveCarriage {
  const out: LiveCarriage = { order: index + 1 };
  if (raw.positionInConsist !== undefined) out.position = raw.positionInConsist;
  if (raw.name) out.name = raw.name;
  const occupancy = occupancyLevel(raw.occupancyStatus);
  if (occupancy) out.occupancy = occupancy;
  if (raw.quietCarriage !== undefined) out.quiet = raw.quietCarriage;
  if (raw.toilet !== undefined && TOILET[raw.toilet]) out.toilet = TOILET[raw.toilet];
  if (raw.luggageRack !== undefined) out.luggage = Boolean(raw.luggageRack);
  return out;
}

export function decodeVehiclePositions(bytes: Uint8Array): DecodedVehicles {
  const raw = FeedMessage.toObject(FeedMessage.decode(bytes), { longs: Number, enums: Number, defaults: false }) as RawFeed;
  const vehicles = new Map<string, LiveVehicle>();
  const stats = { entities: raw.entity?.length ?? 0, vehicles: 0, noTripId: 0, duplicates: 0 };

  for (const entity of raw.entity ?? []) {
    const v = entity.vehicle;
    if (entity.isDeleted || !v) continue;
    stats.vehicles += 1;
    const tripId = v.trip?.tripId;
    if (!tripId) {
      stats.noTripId += 1;
      continue;
    }
    const out: LiveVehicle = {};
    if (v.vehicle?.id) out.vehicleId = v.vehicle.id;
    if (v.vehicle?.label) out.label = v.vehicle.label;
    const descriptor = v.vehicle?.tfnswVehicleDescriptor;
    if (descriptor?.vehicleModel) out.model = descriptor.vehicleModel;
    if (descriptor?.airConditioned !== undefined) out.airConditioned = descriptor.airConditioned;
    if (descriptor?.wheelchairAccessible !== undefined) out.wheelchair = descriptor.wheelchairAccessible;
    const p = v.position;
    if (p && typeof p.latitude === 'number' && typeof p.longitude === 'number') {
      out.position = { lat: round(p.latitude), lon: round(p.longitude) };
      if (typeof p.bearing === 'number') out.position.bearing = Math.round(p.bearing);
      if (typeof p.speed === 'number') out.position.speedMps = Math.round(p.speed * 10) / 10;
      if (p.trackDirection === 0 || p.trackDirection === 1) out.position.trackDirection = p.trackDirection === 0 ? 'up' : 'down';
    }
    // A timestamp of 0 is not a time (seen on real Sydney Trains vehicles).
    if (typeof v.timestamp === 'number' && v.timestamp > 0) out.fixTimeSec = v.timestamp;
    if (v.stopId) out.currentStopId = v.stopId;
    if (v.trip?.routeId) out.routeId = v.trip.routeId;
    if (v.trip?.scheduleRelationship !== undefined) out.scheduleRelationship = v.trip.scheduleRelationship;
    if (v.currentStopSequence !== undefined) out.stopSequence = v.currentStopSequence;
    if (v.currentStatus !== undefined && STOP_STATUS[v.currentStatus]) out.stopStatus = STOP_STATUS[v.currentStatus];
    if (v.congestionLevel) out.congestion = v.congestionLevel;
    if (descriptor?.performingPriorTrip !== undefined) out.performingPriorTrip = descriptor.performingPriorTrip;
    if (descriptor?.specialVehicleAttributes !== undefined) out.specialAttributes = descriptor.specialVehicleAttributes;
    const occupancy = occupancyLevel(v.occupancyStatus);
    if (occupancy) out.occupancy = occupancy;
    if (v.consist && v.consist.length > 0) out.consist = v.consist.slice(0, MAX_CARRIAGES).map(carriage);

    if (vehicles.has(tripId)) stats.duplicates += 1;
    vehicles.set(tripId, out);
  }
  return { feedTimeMs: raw.header?.timestamp ? raw.header.timestamp * 1000 : undefined, vehicles, stats, raw, bytes };
}
