/**
 * Writes the water file for boating (v189):
 *   npm run check-maritime && bash scripts/fetch-water.sh && npm run build-watergrid
 * Land and water are OpenStreetMap's; shallow water and speed zones are Transport for NSW's (CC BY 3.0 AU).
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { applyMarks, buildWaterFile, encodeWaterFile, type LatLon, type Rings } from '../../../packages/app-core/src';

const stop = (why: string): never => { console.error(why); process.exit(1); };
const tiles = existsSync('data/osm-water') ? readdirSync('data/osm-water').filter((f) => f.endsWith('.json')) : [];
if (tiles.length === 0) stop('No tiles in data/osm-water. Run: bash scripts/fetch-water.sh');

interface El { type: string; id: number; lat?: number; lon?: number; nodes?: number[]; tags?: Record<string, string>; members?: { type: string; ref: number }[] }
const nodes = new Map<number, LatLon>(), ways = new Map<number, El>(), rels = new Map<number, El>();
for (const file of tiles) {
  for (const e of (JSON.parse(readFileSync(`data/osm-water/${file}`, 'utf8')) as { elements?: El[] }).elements ?? []) {
    if (e.type === 'node') nodes.set(e.id, { lat: e.lat!, lon: e.lon! });
    // The same way can come back twice, once with tags and once bare.
    else if (e.type === 'way') { if (e.tags || !ways.has(e.id)) ways.set(e.id, e); }
    else rels.set(e.id, e);
  }
}
const line = (w: El | undefined): LatLon[] => (w?.nodes ?? []).flatMap((id) => nodes.get(id) ?? []);
const isWater = (t?: Record<string, string>) => t?.natural === 'water' || t?.waterway === 'riverbank';
const coastlines = [...ways.values()].filter((w) => w.tags?.natural === 'coastline').map(line);
const water: Rings[] = [...ways.values()].filter((w) => isWater(w.tags) && w.nodes![0] === w.nodes![w.nodes!.length - 1]).map((w) => [line(w)]);
for (const r of rels.values()) {
  if (!isWater(r.tags)) continue;
  // Member ways are joined end to end into closed rings.
  const parts = (r.members ?? []).filter((m) => m.type === 'way').flatMap((m) => (ways.get(m.ref)?.nodes ? [[...ways.get(m.ref)!.nodes!]] : []));
  const rings: LatLon[][] = [];
  while (parts.length) {
    const ring = parts.pop()!;
    while (ring[0] !== ring[ring.length - 1]) {
      const end = ring[ring.length - 1]!;
      const k = parts.findIndex((p) => p[0] === end || p[p.length - 1] === end);
      if (k < 0) break;
      const [next] = parts.splice(k, 1);
      ring.push(...(next![0] === end ? next! : next!.reverse()).slice(1));
    }
    if (ring[0] === ring[ring.length - 1]) rings.push(ring.flatMap((id) => nodes.get(id) ?? []));
  }
  if (rings.length) water.push(rings);
}

interface Feature { geometry?: { type?: string; coordinates?: unknown }; properties?: Record<string, unknown> }
const maritime = (pattern: RegExp): Feature[] => {
  const name = existsSync('data/maritime') ? readdirSync('data/maritime').find((f) => pattern.test(f) && f.endsWith('.geojson')) : undefined;
  if (!name) stop(`No ${pattern.source} file in data/maritime. Run: npm run check-maritime`);
  return (JSON.parse(readFileSync(`data/maritime/${name}`, 'utf8')) as { features: Feature[] }).features;
};
const rings = (f: Feature): Rings => {
  const c = f.geometry?.coordinates;
  const polygons = f.geometry?.type === 'Polygon' ? [c as number[][][]] : f.geometry?.type === 'MultiPolygon' ? (c as number[][][][]) : [];
  return polygons.flat().map((ring) => ring.map((p) => ({ lat: p[1]!, lon: p[0]! })));
};
const shallow = maritime(/shallow/).map(rings).filter((r) => r.length);
const zones = maritime(/speed-zone/).map((f) => ({ knots: Number(f.properties?.SPEED_LIMIT_KNOTS), rings: rings(f) })).filter((z) => z.knots > 0);
if (shallow.length === 0) stop('The shallow water file has no areas: not building a water file without them.');

const marks = maritime(/aid-to-navigation/).flatMap((f) => {
  const p = f.geometry?.type === 'Point' ? (f.geometry.coordinates as number[]) : undefined;
  return p ? [{ lat: p[1]!, lon: p[0]!, type: Number(f.properties?.TYPE) }] : [];
});

const file = buildWaterFile({ coastlines, water, shallow, zones }, { south: -34.15, west: 150.75, north: -33.4, east: 151.4 }, 20, new Date().toISOString().slice(0, 10));
// A gap in the coastline lets sea and land run together, which shows up as almost no water.
if (file.cells.filter((v) => (v & 1) === 0).length < file.cells.length * 0.02) stop('Almost no water came out: a download tile is probably missing. Run: bash scripts/fetch-water.sh');
const summary = applyMarks(file, marks);
file.marks = summary.marks;
writeFileSync('data/watergrid.bin', encodeWaterFile(file));
const share = (test: (v: number) => boolean) => `${((100 * file.cells.filter(test).length) / file.cells.length).toFixed(1)}%`;
console.log(`data/watergrid.bin: ${(file.cells.length / 1e6).toFixed(1)} MB, water ${share((v) => (v & 1) === 0)}, shallow water ${share((v) => (v & 3) === 2)}`);
console.log(`${coastlines.length} coastline ways, ${water.length} water areas, ${shallow.length} shallow areas, ${zones.length} speed zones`);
console.log(`${summary.marks.length} navigation marks, ${summary.pairs} red and green pairs (${summary.pairsAgreeing} of ${summary.pairsChecked} agree with the direction from the sea), ${summary.channelCells} channel squares`);
