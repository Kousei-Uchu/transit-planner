/**
 * Reads an Overpass API reply (`[out:json]`, `out body; >; out body qt;`) into the plain `OsmData` that `roadGraph.ts` builds from
 * (M10k step 1, v160). Pure and unit-tested on made-up elements; not yet run on a real Overpass reply.
 * Nodes that appear in more than one tile are kept once.
 */
import type { OsmData, OsmNode, OsmRelation, OsmWay } from './roadGraph';

export interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  nodes?: number[];
  members?: { type: 'node' | 'way' | 'relation'; ref: number; role: string }[];
}

export function overpassToOsm(elementLists: readonly (readonly OverpassElement[])[]): OsmData {
  const nodes = new Map<number, OsmNode>();
  const ways = new Map<number, OsmWay>();
  const relations = new Map<number, OsmRelation>();
  for (const list of elementLists) {
    for (const e of list) {
      if (e.type === 'node' && e.lat !== undefined && e.lon !== undefined) {
        const prev = nodes.get(e.id);
        // A tile that lists the node with tags (traffic signals) wins over one that lists only the position.
        if (!prev || (e.tags && !prev.tags)) nodes.set(e.id, { id: e.id, lat: e.lat, lon: e.lon, ...(e.tags ? { tags: e.tags } : {}) });
      } else if (e.type === 'way' && e.nodes && e.tags) {
        ways.set(e.id, { id: e.id, nodes: e.nodes, tags: e.tags });
      } else if (e.type === 'relation' && e.members && e.tags?.type === 'restriction') {
        relations.set(e.id, { id: e.id, tags: e.tags, members: e.members });
      }
    }
  }
  // A way cut by a tile edge can name nodes that never arrived: drop those references rather than draw a road to nowhere.
  const keptWays: OsmWay[] = [];
  for (const w of ways.values()) {
    const ok = w.nodes.filter((n) => nodes.has(n));
    if (ok.length >= 2) keptWays.push(ok.length === w.nodes.length ? w : { ...w, nodes: ok });
  }
  return { nodes: [...nodes.values()], ways: keptWays, relations: [...relations.values()] };
}
