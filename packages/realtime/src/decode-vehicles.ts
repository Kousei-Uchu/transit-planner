import { ProtoReader } from './decode';
import { occupancyLevel, type LiveCarriage, type LiveVehicle, type ToiletKind } from './vehicles';

/**
 * A small GTFS-realtime vehicle-position decoder with no dependencies, so it runs inside JavaScriptCore in the iPhone app
 * (the proxy decodes the same feed with protobufjs in apps/proxy/src/decode-vehicles.ts; a test checks the two agree on the same
 * file, including TfNSW's 1007 extensions). It builds the same `LiveVehicle` the proxy builds, so `buildVehicleView` and the notes
 * work the same on the phone and on the web.
 *
 * Field numbers are the ones in the proxy's schema (gtfs-realtime v2.0 plus the 1007 extensions). Unknown fields are skipped.
 * Vehicles whose trip id is not in `wanted` are skipped without reading the rest of their entity, which is most of a large feed.
 */

export interface DecodedVehiclesLite {
  /** Header timestamp in ms since the Unix epoch, or undefined if the feed had none. */
  feedTimeMs?: number;
  /** By trip id. When two vehicles name the same trip the later entry wins. */
  vehicles: Record<string, LiveVehicle>;
  /** Entities read, and vehicles kept. */
  entities: number;
  kept: number;
}

/** The most carriages kept for one vehicle (the proxy's cap). */
export const MAX_CONSIST_CARS = 20;

const STOP_STATUS: Record<number, 'incoming' | 'stopped' | 'in_transit'> = { 0: 'incoming', 1: 'stopped', 2: 'in_transit' };
const TOILET: Record<number, ToiletKind> = { 0: 'none', 1: 'normal', 2: 'accessible' };
/** Positions are float32 in the feed; five decimals (about 1 m) is all the precision there is. */
const round = (n: number): number => Math.round(n * 1e5) / 1e5;

/** A float32 field (wire type 5). */
function float32(r: ProtoReader): number {
  if (r.pos + 4 > r.end) throw new Error('Truncated feed');
  const value = new DataView(r.buf.buffer, r.buf.byteOffset + r.pos, 4).getFloat32(0, true);
  r.pos += 4;
  return value;
}

interface RawTrip { tripId?: string; scheduleRelationship?: number; routeId?: string }

function readTrip(r: ProtoReader): RawTrip {
  const d: RawTrip = {};
  for (let t = r.tag(); t; t = r.tag()) {
    if (t.field === 1 && t.wire === 2) d.tripId = r.string();
    else if (t.field === 4 && t.wire === 0) d.scheduleRelationship = r.int32();
    else if (t.field === 5 && t.wire === 2) d.routeId = r.string();
    else r.skip(t.wire);
  }
  return d;
}

/** The trip id of a VehiclePosition without reading anything else. */
function peekTripId(r: ProtoReader): string | undefined {
  for (let t = r.tag(); t; t = r.tag()) {
    if (t.field === 1 && t.wire === 2) return readTrip(r.message()).tripId;
    r.skip(t.wire);
  }
  return undefined;
}

function readCarriage(r: ProtoReader, index: number): LiveCarriage {
  let name: string | undefined, position: number | undefined, occupancy: number | undefined, quiet: boolean | undefined, toilet: number | undefined, luggage: boolean | undefined;
  for (let t = r.tag(); t; t = r.tag()) {
    if (t.field === 1 && t.wire === 2) name = r.string();
    else if (t.field === 2 && t.wire === 0) position = r.int32();
    else if (t.field === 3 && t.wire === 0) occupancy = r.int32();
    else if (t.field === 4 && t.wire === 0) quiet = r.bool();
    else if (t.field === 5 && t.wire === 0) toilet = r.int32();
    else if (t.field === 6 && t.wire === 0) luggage = r.bool();
    else r.skip(t.wire);
  }
  const out: LiveCarriage = { order: index + 1 };
  if (position !== undefined) out.position = position;
  if (name) out.name = name;
  const level = occupancyLevel(occupancy);
  if (level) out.occupancy = level;
  if (quiet !== undefined) out.quiet = quiet;
  if (toilet !== undefined && TOILET[toilet]) out.toilet = TOILET[toilet];
  if (luggage !== undefined) out.luggage = luggage;
  return out;
}

/** Reads one VehiclePosition into a LiveVehicle, the same fields in the same cases as the proxy's decoder. */
function readVehicle(r: ProtoReader): { tripId?: string; vehicle: LiveVehicle } {
  let trip: RawTrip = {};
  let lat: number | undefined, lon: number | undefined, bearing: number | undefined, speed: number | undefined, trackDirection: number | undefined;
  let timestamp: number | undefined, stopId: string | undefined, stopSequence: number | undefined, status: number | undefined, congestion: number | undefined;
  let vehicleId: string | undefined, label: string | undefined, occupancy: number | undefined;
  let model: string | undefined, airConditioned: boolean | undefined, wheelchair: number | undefined, priorTrip: boolean | undefined, special: number | undefined;
  const cars: LiveCarriage[] = [];
  let carCount = 0;

  for (let t = r.tag(); t; t = r.tag()) {
    if (t.field === 1 && t.wire === 2) trip = readTrip(r.message());
    else if (t.field === 2 && t.wire === 2) {
      const p = r.message();
      for (let f = p.tag(); f; f = p.tag()) {
        if (f.field === 1 && f.wire === 5) lat = float32(p);
        else if (f.field === 2 && f.wire === 5) lon = float32(p);
        else if (f.field === 3 && f.wire === 5) bearing = float32(p);
        else if (f.field === 5 && f.wire === 5) speed = float32(p);
        else if (f.field === 1007 && f.wire === 0) trackDirection = p.int32();
        else p.skip(f.wire);
      }
    } else if (t.field === 3 && t.wire === 0) stopSequence = r.uint64();
    else if (t.field === 4 && t.wire === 0) status = r.int32();
    else if (t.field === 5 && t.wire === 0) timestamp = r.uint64();
    else if (t.field === 6 && t.wire === 0) congestion = r.int32();
    else if (t.field === 7 && t.wire === 2) stopId = r.string();
    else if (t.field === 8 && t.wire === 2) {
      const d = r.message();
      for (let f = d.tag(); f; f = d.tag()) {
        if (f.field === 1 && f.wire === 2) vehicleId = d.string();
        else if (f.field === 2 && f.wire === 2) label = d.string();
        else if (f.field === 1007 && f.wire === 2) {
          const x = d.message();
          for (let g = x.tag(); g; g = x.tag()) {
            if (g.field === 1 && g.wire === 0) airConditioned = x.bool();
            else if (g.field === 2 && g.wire === 0) wheelchair = x.int32();
            else if (g.field === 3 && g.wire === 2) model = x.string();
            else if (g.field === 4 && g.wire === 0) priorTrip = x.bool();
            else if (g.field === 5 && g.wire === 0) special = x.int32();
            else x.skip(g.wire);
          }
        } else d.skip(f.wire);
      }
    } else if (t.field === 9 && t.wire === 0) occupancy = r.int32();
    else if (t.field === 1007 && t.wire === 2) {
      const car = r.message();
      // Counted past the cap so the cars are the first MAX_CONSIST_CARS, as in the proxy.
      if (carCount < MAX_CONSIST_CARS) cars.push(readCarriage(car, carCount));
      carCount += 1;
    } else r.skip(t.wire);
  }

  const out: LiveVehicle = {};
  if (vehicleId) out.vehicleId = vehicleId;
  if (label) out.label = label;
  if (model) out.model = model;
  if (airConditioned !== undefined) out.airConditioned = airConditioned;
  if (wheelchair !== undefined) out.wheelchair = wheelchair;
  if (lat !== undefined && lon !== undefined) {
    out.position = { lat: round(lat), lon: round(lon) };
    if (bearing !== undefined) out.position.bearing = Math.round(bearing);
    if (speed !== undefined) out.position.speedMps = Math.round(speed * 10) / 10;
    if (trackDirection === 0 || trackDirection === 1) out.position.trackDirection = trackDirection === 0 ? 'up' : 'down';
  }
  // A timestamp of 0 is not a time (seen on real Sydney Trains vehicles).
  if (timestamp !== undefined && timestamp > 0) out.fixTimeSec = timestamp;
  if (stopId) out.currentStopId = stopId;
  if (trip.routeId) out.routeId = trip.routeId;
  if (trip.scheduleRelationship !== undefined) out.scheduleRelationship = trip.scheduleRelationship;
  if (stopSequence !== undefined) out.stopSequence = stopSequence;
  if (status !== undefined && STOP_STATUS[status]) out.stopStatus = STOP_STATUS[status];
  if (congestion) out.congestion = congestion;
  if (priorTrip !== undefined) out.performingPriorTrip = priorTrip;
  if (special !== undefined) out.specialAttributes = special;
  const level = occupancyLevel(occupancy);
  if (level) out.occupancy = level;
  if (cars.length > 0) out.consist = cars;
  return { ...(trip.tripId ? { tripId: trip.tripId } : {}), vehicle: out };
}

export function decodeVehiclesLite(bytes: Uint8Array, wanted?: ReadonlySet<string>): DecodedVehiclesLite {
  const root = new ProtoReader(bytes);
  const vehicles: Record<string, LiveVehicle> = {};
  let feedTimeMs: number | undefined;
  let entities = 0;
  let kept = 0;

  for (let t = root.tag(); t; t = root.tag()) {
    if (t.field === 1 && t.wire === 2) {
      const header = root.message();
      for (let h = header.tag(); h; h = header.tag()) {
        if (h.field === 3 && h.wire === 0) { const ts = header.uint64(); if (ts) feedTimeMs = ts * 1000; } else header.skip(h.wire);
      }
    } else if (t.field === 2 && t.wire === 2) {
      entities += 1;
      const entity = root.message();
      let deleted = false;
      let body: ProtoReader | undefined;
      for (let e = entity.tag(); e; e = entity.tag()) {
        if (e.field === 2 && e.wire === 0) deleted = entity.bool();
        else if (e.field === 4 && e.wire === 2) body = entity.message();
        else entity.skip(e.wire);
      }
      if (deleted || !body) continue;
      if (wanted) {
        const id = peekTripId(new ProtoReader(body.buf, body.end).at(body.pos));
        if (!id || !wanted.has(id)) continue;
      }
      const read = readVehicle(body);
      if (!read.tripId) continue;
      kept += 1;
      vehicles[read.tripId] = read.vehicle;
    } else root.skip(t.wire);
  }
  return { ...(feedTimeMs !== undefined ? { feedTimeMs } : {}), vehicles, entities, kept };
}
