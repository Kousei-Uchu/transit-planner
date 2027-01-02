/**
 * Compact binary timetable format ("TTB1").
 * Layout: magic, header length (u32 LE), header JSON (names, routes, services, trip ids), then a body of
 * zig-zag varints: stops (coordinates as 1e-6 degree deltas), then patterns (stop indices, then per trip the
 * service, first departure and the dwell and ride deltas). Coordinates are rounded to 1e-6 degrees (about 0.1 m).
 * Decoding returns the normal Timetable object, so the engine is unchanged.
 */
import type { Pattern, Timetable } from './types';

/** UTF-8 decode that works where TextDecoder is missing (older React Native runtimes). */
export function utf8Decode(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(bytes);
  let out = '';
  const chunk: number[] = [];
  const flush = (): void => {
    out += String.fromCharCode(...chunk);
    chunk.length = 0;
  };
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i++] as number;
    let cp = b;
    if (b >= 0xf0) cp = ((b & 7) << 18) | (((bytes[i++] as number) & 63) << 12) | (((bytes[i++] as number) & 63) << 6) | ((bytes[i++] as number) & 63);
    else if (b >= 0xe0) cp = ((b & 15) << 12) | (((bytes[i++] as number) & 63) << 6) | ((bytes[i++] as number) & 63);
    else if (b >= 0xc0) cp = ((b & 31) << 6) | ((bytes[i++] as number) & 63);
    if (cp >= 0x10000) {
      cp -= 0x10000;
      chunk.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023));
    } else chunk.push(cp);
    if (chunk.length > 8000) flush();
  }
  flush();
  return out;
}

const MAGIC = [0x54, 0x54, 0x42, 0x31]; // "TTB1"

class Writer {
  private buf = new Uint8Array(1 << 20);
  length = 0;
  private ensure(extra: number): void {
    if (this.length + extra <= this.buf.length) return;
    const next = new Uint8Array(Math.max(this.buf.length * 2, this.length + extra));
    next.set(this.buf);
    this.buf = next;
  }
  byte(value: number): void {
    this.ensure(1);
    this.buf[this.length++] = value;
  }
  /** Signed integer as zig-zag varint (safe up to 2^31 in magnitude). */
  int(value: number): void {
    let n = value < 0 ? -value * 2 - 1 : value * 2;
    this.ensure(10);
    while (n >= 128) {
      this.buf[this.length++] = (n % 128) | 128;
      n = Math.floor(n / 128);
    }
    this.buf[this.length++] = n;
  }
  bytes(data: Uint8Array): void {
    this.ensure(data.length);
    this.buf.set(data, this.length);
    this.length += data.length;
  }
  result(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

class Reader {
  constructor(private readonly buf: Uint8Array, public pos: number) {}
  int(): number {
    let n = 0;
    let scale = 1;
    for (;;) {
      const b = this.buf[this.pos++] as number;
      n += (b & 127) * scale;
      if (b < 128) break;
      scale *= 128;
    }
    return n % 2 === 1 ? -(n + 1) / 2 : n / 2;
  }
}

export function encodeTimetable(tt: Timetable): Uint8Array {
  const header = JSON.stringify({
    formatVersion: tt.formatVersion,
    generatedAt: tt.generatedAt,
    // The fourth element (parent station id) is written only for stops that have one, so older readers ignore it and older files still load.
    stops: tt.stops.map((s) => (s.parent ? [s.id, s.name, s.wheelchair ?? 0, s.parent] : [s.id, s.name, s.wheelchair ?? 0])),
    routes: tt.routes,
    services: tt.services,
    tripIds: tt.patterns.map((p) => p.trips.map((t) => t.tripId)),
    // [pattern, no boarding, no alighting] for the patterns that have either. Older readers ignore it (v215).
    ...(tt.patterns.some((p) => p.noBoard || p.noAlight)
      ? { restrictions: tt.patterns.flatMap((p, i) => (p.noBoard || p.noAlight ? [[i, p.noBoard ?? [], p.noAlight ?? []]] : [])) }
      : {}),
  });
  const headerBytes = new TextEncoder().encode(header);
  const w = new Writer();
  for (const b of MAGIC) w.byte(b);
  for (let i = 0; i < 4; i++) w.byte((headerBytes.length >>> (8 * i)) & 255);
  w.bytes(headerBytes);

  let lat = 0;
  let lon = 0;
  for (const s of tt.stops) {
    const la = Math.round(s.lat * 1e6);
    const lo = Math.round(s.lon * 1e6);
    w.int(la - lat);
    w.int(lo - lon);
    lat = la;
    lon = lo;
  }
  for (const p of tt.patterns) {
    w.int(p.routeIndex);
    w.int(p.stops.length);
    let prev = 0;
    for (const s of p.stops) {
      w.int(s - prev);
      prev = s;
    }
    w.int(p.trips.length);
    let prevFirst = 0;
    for (const t of p.trips) {
      w.int(t.serviceIndex);
      w.int((t.dep[0] as number) - prevFirst);
      prevFirst = t.dep[0] as number;
      w.int(t.arr[0] as number - (t.dep[0] as number)); // first arrival is stored relative to first departure
      for (let i = 1; i < p.stops.length; i++) {
        w.int((t.arr[i] as number) - (t.dep[i - 1] as number)); // ride time
        w.int((t.dep[i] as number) - (t.arr[i] as number)); // dwell
      }
    }
  }
  return w.result();
}

export function decodeTimetable(bytes: Uint8Array): Timetable {
  if (MAGIC.some((b, i) => bytes[i] !== b)) throw new Error('Not a TTB1 timetable file');
  const headerLength = (bytes[4] as number) | ((bytes[5] as number) << 8) | ((bytes[6] as number) << 16) | ((bytes[7] as number) * 2 ** 24);
  const header = JSON.parse(utf8Decode(bytes.subarray(8, 8 + headerLength)));
  const r = new Reader(bytes, 8 + headerLength);

  let lat = 0;
  let lon = 0;
  const stops = (header.stops as [string, string, 0 | 1 | 2, string?][]).map(([id, name, wheelchair, parent]) => {
    lat += r.int();
    lon += r.int();
    return { id, name, lat: lat / 1e6, lon: lon / 1e6, ...(wheelchair ? { wheelchair } : {}), ...(parent ? { parent } : {}) };
  });
  const patterns: Pattern[] = (header.tripIds as string[][]).map((ids) => {
    const routeIndex = r.int();
    const stopCount = r.int();
    const patternStops: number[] = [];
    let prev = 0;
    for (let i = 0; i < stopCount; i++) {
      prev += r.int();
      patternStops.push(prev);
    }
    const tripCount = r.int();
    const trips = [];
    let prevFirst = 0;
    for (let k = 0; k < tripCount; k++) {
      const serviceIndex = r.int();
      prevFirst += r.int();
      const arr = new Array<number>(stopCount);
      const dep = new Array<number>(stopCount);
      dep[0] = prevFirst;
      arr[0] = prevFirst + r.int();
      for (let i = 1; i < stopCount; i++) {
        arr[i] = (dep[i - 1] as number) + r.int();
        dep[i] = (arr[i] as number) + r.int();
      }
      trips.push({ tripId: ids[k] as string, serviceIndex, arr, dep });
    }
    return { routeIndex, stops: patternStops, trips };
  });
  for (const [i, noBoard, noAlight] of (header.restrictions ?? []) as [number, number[], number[]][]) {
    const pattern = patterns[i] as Pattern;
    if (noBoard.length) pattern.noBoard = noBoard;
    if (noAlight.length) pattern.noAlight = noAlight;
  }
  return { formatVersion: header.formatVersion, generatedAt: header.generatedAt, stops, routes: header.routes, patterns, services: header.services };
}
