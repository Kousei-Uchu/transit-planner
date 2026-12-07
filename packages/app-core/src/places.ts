import { haversineMeters, type TransitMode } from '@transit/engine';
import { STATION_MASK, modesOf } from './modes';

/** Platforms or stands sharing a name and sitting close together, shown as one place. */
export interface PlaceGroup { name: string; lat: number; lon: number; modes: number; stopCount: number; lower: string }
export interface PlaceHit { name: string; lat: number; lon: number; modes: TransitMode[]; stopCount: number }

/** "Central Station, Platform 16" becomes "Central Station". */
export function groupName(stopName: string): string {
  const station = /^(.+?\b(?:Station|Wharf)),/.exec(stopName);
  if (station) return station[1] as string;
  return stopName.replace(/,\s*(?:Platform\s*\w+|Stand\s*\w+|Wharf\s*\w+|Side\s*\w+)\s*$/i, '');
}

interface Cluster extends PlaceGroup { sumLat: number; sumLon: number }

export function buildGroups(stops: { name: string; lat: number; lon: number }[], stopModes: ArrayLike<number>): PlaceGroup[] {
  const byName = new Map<string, Cluster[]>();
  const all: Cluster[] = [];
  stops.forEach((stop, i) => {
    const name = groupName(stop.name);
    const list = byName.get(name) ?? [];
    let c = list.find((x) => haversineMeters(x, stop) <= 400);
    if (!c) {
      c = { name, lat: stop.lat, lon: stop.lon, modes: 0, stopCount: 0, lower: name.toLowerCase(), sumLat: 0, sumLon: 0 };
      list.push(c);
      byName.set(name, list);
      all.push(c);
    }
    c.stopCount += 1;
    c.sumLat += stop.lat;
    c.sumLon += stop.lon;
    c.lat = c.sumLat / c.stopCount;
    c.lon = c.sumLon / c.stopCount;
    c.modes |= stopModes[i] ?? 0;
  });
  return all.map(({ sumLat, sumLon, ...group }) => group);
}

/** Every typed word must appear; prefix and whole-word matches first, stations before bus stops. */
export function searchGroups(groups: PlaceGroup[], query: string, limit = 8): PlaceHit[] {
  const words = query.toLowerCase().split(/[^a-z0-9']+/).filter(Boolean);
  if (words.length === 0) return [];
  const phrase = words.join(' ');
  const scored: { g: PlaceGroup; score: number }[] = [];
  for (const g of groups) {
    if (!words.every((w) => g.lower.includes(w))) continue;
    const padded = ` ${g.lower.replace(/[^a-z0-9']+/g, ' ')}`;
    let score = g.lower.startsWith(phrase) ? 0 : words.every((w) => padded.includes(` ${w}`)) ? 10 : 20;
    if ((g.modes & STATION_MASK) !== 0) score -= 6;
    scored.push({ g, score: score + g.lower.length * 0.05 });
  }
  scored.sort((a, b) => a.score - b.score || a.g.name.localeCompare(b.g.name));
  return scored.slice(0, limit).map(({ g }) => ({ name: g.name, lat: g.lat, lon: g.lon, modes: modesOf(g.modes), stopCount: g.stopCount }));
}
