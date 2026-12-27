import type { ElevationSource } from './walkfeatured';

/**
 * An `ElevationSource` over a regular grid of heights (a digital elevation model cut to the walking area), with bilinear
 * interpolation. Rows run north to south, as in a GeoTIFF: `heights[0]` is the northernmost row. A cell holding `noData`
 * (or NaN) makes any point it contributes to return undefined, so the gradient feature skips that edge instead of guessing.
 *
 * Reading a real file (GeoTIFF from the NSW 5 m DEM, or Copernicus GLO-30) is not done here; see docs/walking-graph.md,
 * "Elevation sources". This class only holds heights once something has read them.
 */
export interface ElevationGridSpec {
  /** Latitude and longitude of the centre of the north-west cell. */
  northLat: number;
  westLon: number;
  /** Cell size in degrees (positive). */
  cellDeg: number;
  cols: number;
  rows: number;
  /** rows x cols heights in metres, row-major. */
  heights: ArrayLike<number>;
  noData?: number;
}

export class GridElevation implements ElevationSource {
  constructor(private readonly g: ElevationGridSpec) {
    if (g.cols < 2 || g.rows < 2) throw new Error('An elevation grid needs at least 2 x 2 cells.');
    if (g.heights.length !== g.cols * g.rows) throw new Error(`Expected ${g.cols * g.rows} heights, got ${g.heights.length}.`);
    if (!(g.cellDeg > 0)) throw new Error('cellDeg must be positive.');
  }

  private cell(r: number, c: number): number | undefined {
    const v = this.g.heights[r * this.g.cols + c]!;
    return Number.isFinite(v) && v !== this.g.noData ? v : undefined;
  }

  heightM(lat: number, lon: number): number | undefined {
    const eps = 1e-9;
    const y = (this.g.northLat - lat) / this.g.cellDeg;
    const x = (lon - this.g.westLon) / this.g.cellDeg;
    if (!(y >= -eps && x >= -eps && y <= this.g.rows - 1 + eps && x <= this.g.cols - 1 + eps)) return undefined;
    const yc = Math.max(0, Math.min(this.g.rows - 1, y)), xc = Math.max(0, Math.min(this.g.cols - 1, x));
    const r0 = Math.min(Math.floor(yc), this.g.rows - 2), c0 = Math.min(Math.floor(xc), this.g.cols - 2);
    const fy = yc - r0, fx = xc - c0;
    // Only cells with a weight count, so a point exactly on a good cell centre is not spoilt by a no-data neighbour.
    let sum = 0;
    for (const [r, c, w] of [[r0, c0, (1 - fy) * (1 - fx)], [r0, c0 + 1, (1 - fy) * fx], [r0 + 1, c0, fy * (1 - fx)], [r0 + 1, c0 + 1, fy * fx]] as const) {
      if (w < 1e-9) continue;
      const v = this.cell(r, c);
      if (v === undefined) return undefined;
      sum += v * w;
    }
    return sum;
  }
}
