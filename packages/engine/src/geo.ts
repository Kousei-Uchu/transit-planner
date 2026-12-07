import type { LatLon } from './types';

const EARTH_RADIUS_M = 6_371_008.8;
const METRES_PER_DEGREE_LAT = 111_320;

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Great-circle distance between two points, in metres. */
export function haversineMeters(a: LatLon, b: LatLon): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLon = toRadians(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface NearbyPoint {
  /** Index into the array the StopIndex was built from. */
  index: number;
  distanceM: number;
}

/**
 * A simple uniform grid over latitude/longitude cells.
 * Fast enough for tens of thousands of stops and has no dependencies.
 */
export class StopIndex {
  private readonly cells = new Map<number, number[]>();

  constructor(
    private readonly points: readonly LatLon[],
    /** Cell size in degrees. 0.005 is roughly 550 m, a good match for walking radii. */
    private readonly cellDeg = 0.005,
  ) {
    points.forEach((point, index) => {
      const key = this.keyFor(this.cellY(point.lat), this.cellX(point.lon));
      const bucket = this.cells.get(key);
      if (bucket) bucket.push(index);
      else this.cells.set(key, [index]);
    });
  }

  /** All points within `radiusM` of `center`, nearest first. */
  within(center: LatLon, radiusM: number): NearbyPoint[] {
    const dLat = radiusM / METRES_PER_DEGREE_LAT;
    const cosLat = Math.max(0.01, Math.cos(toRadians(center.lat)));
    const dLon = radiusM / (METRES_PER_DEGREE_LAT * cosLat);

    const minY = this.cellY(center.lat - dLat);
    const maxY = this.cellY(center.lat + dLat);
    const minX = this.cellX(center.lon - dLon);
    const maxX = this.cellX(center.lon + dLon);

    const found: NearbyPoint[] = [];
    for (let cy = minY; cy <= maxY; cy++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const bucket = this.cells.get(this.keyFor(cy, cx));
        if (!bucket) continue;
        for (const index of bucket) {
          const distanceM = haversineMeters(center, this.points[index]);
          if (distanceM <= radiusM) found.push({ index, distanceM });
        }
      }
    }
    return found.sort((a, b) => a.distanceM - b.distanceM);
  }

  private cellX(lon: number): number {
    return Math.floor(lon / this.cellDeg);
  }

  private cellY(lat: number): number {
    return Math.floor(lat / this.cellDeg);
  }

  /** Offsets keep keys unique and non-negative for any real-world coordinate. */
  private keyFor(cy: number, cx: number): number {
    return (cy + 100_000) * 1_000_000 + (cx + 500_000);
  }
}
