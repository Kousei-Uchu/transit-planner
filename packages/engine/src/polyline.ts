import type { LatLon } from './types';

/** Encoded polylines (precision 5, about 1 m): the compact form route shapes are stored in. */
export function encodePolyline(points: readonly LatLon[]): string {
  let out = '';
  let prevLat = 0;
  let prevLon = 0;
  const put = (delta: number): void => {
    let v = delta < 0 ? ~(delta << 1) : delta << 1;
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const p of points) {
    const lat = Math.round(p.lat * 1e5);
    const lon = Math.round(p.lon * 1e5);
    put(lat - prevLat);
    put(lon - prevLon);
    prevLat = lat;
    prevLon = lon;
  }
  return out;
}

export function decodePolyline(text: string): LatLon[] {
  const points: LatLon[] = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  const read = (): number => {
    let result = 0;
    let shift = 0;
    let b: number;
    do {
      b = text.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < text.length) {
    lat += read();
    lon += read();
    points.push({ lat: lat / 1e5, lon: lon / 1e5 });
  }
  return points;
}

const M_PER_DEG = 111_320;

/** Douglas-Peucker simplification; tolerance in metres. Iterative, so long shapes cannot overflow the stack. */
export function simplifyPolyline(points: readonly LatLon[], toleranceM: number): LatLon[] {
  if (points.length < 3) return [...points];
  const cos = Math.cos((points[0]!.lat * Math.PI) / 180);
  const x = (p: LatLon): number => p.lon * M_PER_DEG * cos;
  const y = (p: LatLon): number => p.lat * M_PER_DEG;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop() as [number, number];
    const ax = x(points[a]!), ay = y(points[a]!), dx = x(points[b]!) - ax, dy = y(points[b]!) - ay;
    const len2 = dx * dx + dy * dy;
    let worst = -1;
    let worstDist = toleranceM;
    for (let i = a + 1; i < b; i++) {
      const px = x(points[i]!) - ax, py = y(points[i]!) - ay;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
      const dist = Math.hypot(px - t * dx, py - t * dy);
      if (dist > worstDist) { worstDist = dist; worst = i; }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

/** The part of a route shape between a boarding and an alighting stop, joined to both stops exactly. */
export function sliceShape(shape: readonly LatLon[], from: LatLon, to: LatLon): LatLon[] | undefined {
  if (shape.length < 2) return undefined;
  const d2 = (p: LatLon, q: LatLon): number => (p.lat - q.lat) ** 2 + ((p.lon - q.lon) * 0.83) ** 2;
  let i0 = 0;
  for (let i = 1; i < shape.length; i++) if (d2(shape[i]!, from) < d2(shape[i0]!, from)) i0 = i;
  let i1 = i0;
  for (let i = i0; i < shape.length; i++) if (d2(shape[i]!, to) < d2(shape[i1]!, to)) i1 = i;
  if (i1 <= i0) return undefined;
  return [from, ...shape.slice(i0, i1 + 1), to];
}
