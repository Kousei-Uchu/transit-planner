import { haversineMeters, type LatLon } from '@transit/engine';

/** Where a position sits against a walking path (see docs/walking-guidance.md, section 1). */
export interface PathProgress {
  /** Metres along the path to the point on it nearest the position (0 at the start). */
  alongM: number;
  /** Metres of path left from that nearest point to the end. */
  leftM: number;
  /** Whole path length in metres. */
  totalM: number;
  /** alongM / totalM, 0 to 1 (0 for a path with no length). */
  fraction: number;
  /** Straight-line metres from the position to the nearest point on the path. */
  crossTrackM: number;
  /** Index of the segment (path[i] to path[i+1]) that holds the nearest point. */
  segmentIndex: number;
}

const M_PER_DEG_LAT = 111_320;

/**
 * Snaps a position to a path and reports how far along it is.
 *
 * Works in a flat local frame around the position (metres east and north), which is accurate to well under a
 * metre over the few hundred metres of a walk. Segment lengths use haversine so the total matches the rest of
 * the app. Repeated points are ignored. A path with fewer than two distinct points has no length: the result
 * is zero progress, with the distance to the one point (or Infinity for an empty path) as the cross-track.
 *
 * With `maxAlongM`, only the path up to that many metres from the start is considered. A walk that loops back past its
 * start has two places near the same position, and this keeps the later one from being picked before it has been walked.
 */
export function progressAlongPath(path: readonly LatLon[], fix: LatLon, maxAlongM = Infinity): PathProgress {
  const pts: LatLon[] = [];
  for (const p of path) {
    const last = pts[pts.length - 1];
    if (!last || last.lat !== p.lat || last.lon !== p.lon) pts.push(p);
  }
  if (pts.length < 2) {
    return {
      alongM: 0, leftM: 0, totalM: 0, fraction: 0, segmentIndex: 0,
      crossTrackM: pts.length === 1 ? haversineMeters(fix, pts[0]!) : Infinity,
    };
  }

  const cosLat = Math.cos((fix.lat * Math.PI) / 180);
  const toXY = (p: LatLon): [number, number] => [
    (p.lon - fix.lon) * M_PER_DEG_LAT * cosLat,
    (p.lat - fix.lat) * M_PER_DEG_LAT,
  ];

  const segLen: number[] = [];
  let totalM = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const d = haversineMeters(pts[i]!, pts[i + 1]!);
    segLen.push(d);
    totalM += d;
  }

  let bestDist = Infinity;
  let bestSeg = 0;
  let bestT = 0;
  let startM = 0;
  for (let i = 0; i + 1 < pts.length && startM <= maxAlongM; startM += segLen[i]!, i++) {
    const [ax, ay] = toXY(pts[i]!);
    const [bx, by] = toXY(pts[i + 1]!);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    // The fix is the origin of this frame, so the projection parameter is (-a . d) / |d|^2.
    let t = len2 === 0 ? 0 : (-ax * dx - ay * dy) / len2;
    t = Math.max(0, Math.min(1, t, (maxAlongM - startM) / segLen[i]!));
    const px = ax + t * dx;
    const py = ay + t * dy;
    const dist = Math.hypot(px, py);
    // Strict less-than keeps the earlier segment on ties, so a path that doubles back does not jump ahead.
    if (dist < bestDist) {
      bestDist = dist;
      bestSeg = i;
      bestT = t;
    }
  }

  let alongM = 0;
  for (let i = 0; i < bestSeg; i++) alongM += segLen[i]!;
  alongM += bestT * segLen[bestSeg]!;
  alongM = Math.min(alongM, totalM);

  return {
    alongM,
    leftM: Math.max(0, totalM - alongM),
    totalM,
    fraction: totalM > 0 ? alongM / totalM : 0,
    crossTrackM: bestDist,
    segmentIndex: bestSeg,
  };
}

/** The point `alongM` metres along a path (clamped to its ends), for replaying a walk from a slider or a script. Null for an empty path. */
export function pointAlongPath(path: readonly LatLon[], alongM: number): LatLon | null {
  if (path.length === 0) return null;
  let left = Math.max(0, alongM);
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i]!, b = path[i + 1]!;
    const d = haversineMeters(a, b);
    if (left <= d) {
      const t = d === 0 ? 0 : left / d;
      return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
    }
    left -= d;
  }
  return path[path.length - 1]!;
}
