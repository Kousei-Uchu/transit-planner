/**
 * Which pieces of road data a drive beyond the built-in area needs (v213). Pieces are 0.1 degree squares, as
 * scripts/fetch-roads.sh uses. Every road is taken near the two ends; only the through roads in between, to keep the
 * download small. Learner-banned parks are not marked on these roads.
 */
export interface RoadTile {
  /** Names the piece on disk. */
  key: string;
  /** The Overpass query for it. */
  query: string;
}
export type RoadTilePlan = { found: true; tiles: RoadTile[] } | { found: false; reason: 'too-far' };

/** Proposed limits. 120 pieces is about a 300 km trip. */
export const ROAD_TILES = { maxTiles: 120, corridor: 1, nearEnds: 1 } as const;

const LEFT_OUT = 'footway|path|steps|pedestrian|cycleway|bridleway|corridor|elevator|proposed|construction|raceway|bus_guideway|platform|escape|rest_area|services';
const THROUGH = 'motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link';

export function planRoadTiles(from: { lat: number; lon: number }, to: { lat: number; lon: number }): RoadTilePlan {
  // Counted in whole tenths of a degree, so nothing drifts.
  const cell = (v: number): number => Math.floor(v * 10);
  const ends = [from, to].map((p) => [cell(p.lat), cell(p.lon)] as const);
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(to.lat - from.lat), Math.abs(to.lon - from.lon)) * 20));
  if (steps > 200) return { found: false, reason: 'too-far' };
  const cells = new Map<string, [number, number]>();
  for (let i = 0; i <= steps; i++) {
    const a = cell(from.lat + ((to.lat - from.lat) * i) / steps), b = cell(from.lon + ((to.lon - from.lon) * i) / steps);
    for (let y = a - ROAD_TILES.corridor; y <= a + ROAD_TILES.corridor; y++)
      for (let x = b - ROAD_TILES.corridor; x <= b + ROAD_TILES.corridor; x++) cells.set(`${y},${x}`, [y, x]);
  }
  if (cells.size > ROAD_TILES.maxTiles) return { found: false, reason: 'too-far' };
  const tiles = [...cells.values()].map(([y, x]): RoadTile => {
    const near = ends.some(([a, b]) => Math.abs(a - y) <= ROAD_TILES.nearEnds && Math.abs(b - x) <= ROAD_TILES.nearEnds);
    const kind = near ? `["highway"]["highway"!~"^(${LEFT_OUT})$"]` : `["highway"~"^(${THROUGH})$"]`;
    const box = [y, x, y + 1, x + 1].map((v) => (v / 10).toFixed(1)).join(',');
    return {
      key: `${y}_${x}_${near ? 'all' : 'through'}`,
      query: `[out:json][timeout:90];(way${kind}["access"!~"^(no|private)$"](${box});rel["type"="restriction"](${box}););out body;>;out body qt;`,
    };
  });
  return { found: true, tiles };
}
