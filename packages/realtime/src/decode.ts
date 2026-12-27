import type { LiveStop, LiveStopFlag, LiveTrip } from './types';

/**
 * A small GTFS-realtime trip-update decoder with no dependencies, so it runs inside JavaScriptCore in the iPhone app
 * (the proxy decodes the same feed with protobufjs in apps/proxy/src/decode.ts; a test checks the two agree on the same file).
 *
 * It reads only what trip updates need, using the field numbers of gtfs-realtime.proto (v2.0). Unknown fields, including TfNSW's
 * extensions, are skipped. Trips whose id is not in `wanted` are skipped without reading their stop updates, which is most of
 * a large feed.
 */

export interface DecodedTripUpdates {
  /** Header timestamp in ms since the Unix epoch, or undefined if the feed had none. */
  feedTimeMs?: number;
  trips: Record<string, LiveTrip>;
  /** Entities read, and trips kept. */
  entities: number;
  kept: number;
}

const CANCELED = 3;
const DELETED = 7;

/** A minimal protobuf wire reader. Exported for the alerts decoder in decode-alerts.ts; not meant for other use. */
export class ProtoReader {
  pos = 0;
  constructor(readonly buf: Uint8Array, readonly end: number = buf.length) {}

  get done(): boolean { return this.pos >= this.end; }

  /** A varint as its low and high 32 bits. */
  varint(): { lo: number; hi: number } {
    let lo = 0;
    let hi = 0;
    for (let shift = 0; ; shift += 7) {
      if (this.pos >= this.end) throw new Error('Truncated feed');
      const byte = this.buf[this.pos++] as number;
      const bits = byte & 0x7f;
      if (shift < 28) lo |= bits << shift;
      else if (shift === 28) { lo |= bits << 28; hi |= bits >>> 4; }
      else if (shift < 64) hi |= bits << (shift - 32);
      if ((byte & 0x80) === 0) break;
      if (shift > 63) throw new Error('Bad varint');
    }
    return { lo, hi };
  }

  /** int32 and enum fields: the low 32 bits, signed. Negative values arrive as ten bytes. */
  int32(): number { return this.varint().lo | 0; }

  /** uint64 fields such as the header timestamp, as a number (exact up to 2^53). */
  uint64(): number { const v = this.varint(); return (v.hi >>> 0) * 4294967296 + (v.lo >>> 0); }

  bool(): boolean { const v = this.varint(); return v.lo !== 0 || v.hi !== 0; }

  /** A length-delimited field: a reader over its bytes. The outer reader moves past it. */
  message(): ProtoReader {
    const length = this.varint().lo >>> 0;
    const start = this.pos;
    if (start + length > this.end) throw new Error('Truncated feed');
    this.pos = start + length;
    return new ProtoReader(this.buf, start + length).at(start);
  }

  at(pos: number): ProtoReader { this.pos = pos; return this; }

  string(): string {
    const length = this.varint().lo >>> 0;
    const start = this.pos;
    if (start + length > this.end) throw new Error('Truncated feed');
    this.pos = start + length;
    return utf8(this.buf, start, start + length);
  }

  skip(wire: number): void {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) { const length = this.varint().lo >>> 0; this.pos += length; }
    else if (wire === 5) this.pos += 4;
    else throw new Error(`Unsupported wire type ${wire}`);
    if (this.pos > this.end) throw new Error('Truncated feed');
  }

  /** The next field's number and wire type, or undefined at the end. */
  tag(): { field: number; wire: number } | undefined {
    if (this.done) return undefined;
    const t = this.varint().lo >>> 0;
    return { field: t >>> 3, wire: t & 7 };
  }
}

/** UTF-8 to text. Trip and stop ids are ASCII in practice; other characters are decoded properly anyway. */
export function utf8(buf: Uint8Array, start: number, end: number): string {
  let out = '';
  for (let i = start; i < end;) {
    const b = buf[i++] as number;
    if (b < 0x80) out += String.fromCharCode(b);
    else if (b >= 0xc0 && b < 0xe0 && i < end) out += String.fromCharCode(((b & 0x1f) << 6) | ((buf[i++] as number) & 0x3f));
    else if (b >= 0xe0 && b < 0xf0 && i + 1 < end) {
      out += String.fromCharCode(((b & 0x0f) << 12) | (((buf[i++] as number) & 0x3f) << 6) | ((buf[i++] as number) & 0x3f));
    } else if (b >= 0xf0 && i + 2 < end) {
      const cp = ((b & 0x07) << 18) | (((buf[i++] as number) & 0x3f) << 12) | (((buf[i++] as number) & 0x3f) << 6) | ((buf[i++] as number) & 0x3f);
      out += String.fromCodePoint(cp);
    } else out += '�';
  }
  return out;
}

interface TripDescriptor { tripId?: string; startDate?: string; relationship?: number }

function readTripDescriptor(r: ProtoReader): TripDescriptor {
  const d: TripDescriptor = {};
  for (let t = r.tag(); t; t = r.tag()) {
    if (t.field === 1 && t.wire === 2) d.tripId = r.string();
    else if (t.field === 3 && t.wire === 2) d.startDate = r.string();
    else if (t.field === 4 && t.wire === 0) d.relationship = r.int32();
    else r.skip(t.wire);
  }
  return d;
}

/** StopTimeEvent.delay (field 1), or undefined when the event gives only an absolute time. */
function readEventDelay(r: ProtoReader): number | undefined {
  let delay: number | undefined;
  for (let t = r.tag(); t; t = r.tag()) {
    if (t.field === 1 && t.wire === 0) delay = r.int32();
    else r.skip(t.wire);
  }
  return delay;
}

/** Finds the trip id of a TripUpdate without reading anything else, so unwanted trips cost almost nothing. */
function peekTripId(bytes: ProtoReader): string | undefined {
  for (let t = bytes.tag(); t; t = bytes.tag()) {
    if (t.field === 1 && t.wire === 2) return readTripDescriptor(bytes.message()).tripId;
    bytes.skip(t.wire);
  }
  return undefined;
}

export function decodeTripUpdatesLite(bytes: Uint8Array, wanted?: ReadonlySet<string>): DecodedTripUpdates {
  const root = new ProtoReader(bytes);
  const trips: Record<string, LiveTrip> = {};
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
      let update: ProtoReader | undefined;
      for (let e = entity.tag(); e; e = entity.tag()) {
        if (e.field === 2 && e.wire === 0) deleted = entity.bool();
        else if (e.field === 3 && e.wire === 2) update = entity.message();
        else entity.skip(e.wire);
      }
      if (deleted || !update) continue;
      const id = peekTripId(new ProtoReader(update.buf, update.end).at(update.pos));
      if (!id || (wanted && !wanted.has(id))) continue;
      kept += 1;
      trips[id] = readTripUpdate(update);
    } else root.skip(t.wire);
  }
  return { ...(feedTimeMs !== undefined ? { feedTimeMs } : {}), trips, entities, kept };
}

function readTripUpdate(r: ProtoReader): LiveTrip {
  const stops: LiveStop[] = [];
  let descriptor: TripDescriptor = {};
  let delay: number | undefined;
  for (let t = r.tag(); t; t = r.tag()) {
    if (t.field === 1 && t.wire === 2) descriptor = readTripDescriptor(r.message());
    else if (t.field === 5 && t.wire === 0) delay = r.int32();
    else if (t.field === 2 && t.wire === 2) {
      const s = r.message();
      let stopId: string | undefined;
      let arrival: number | undefined;
      let departure: number | undefined;
      let relationship = 0;
      for (let f = s.tag(); f; f = s.tag()) {
        if (f.field === 4 && f.wire === 2) stopId = s.string();
        else if (f.field === 2 && f.wire === 2) arrival = readEventDelay(s.message());
        else if (f.field === 3 && f.wire === 2) departure = readEventDelay(s.message());
        else if (f.field === 5 && f.wire === 0) relationship = s.int32();
        else s.skip(f.wire);
      }
      if (!stopId) continue;
      const flag: LiveStopFlag = relationship === 1 ? 1 : relationship === 2 ? 2 : 0;
      stops.push([stopId, arrival ?? null, departure ?? null, flag]);
    } else r.skip(t.wire);
  }
  const trip: LiveTrip = { stops };
  if (descriptor.startDate) trip.start = descriptor.startDate;
  if (descriptor.relationship === CANCELED || descriptor.relationship === DELETED) trip.cancelled = true;
  if (delay !== undefined) trip.delay = delay;
  return trip;
}
