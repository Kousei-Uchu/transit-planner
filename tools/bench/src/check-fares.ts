/**
 * Fare check on the REAL timetable (data/timetable.json). Needs no key.
 *
 *   npm run check-fares
 *   npm run check-fares -- --file data/timetable.json --date 2026-12-08 --samples 12
 *
 * 1. Lists every rail and metro route short name and says whether the fare code treats it as Sydney (peak from 06:30)
 *    or intercity (peak from 06:00). Anything in the wrong group is a bug to report.
 * 1b. Lists how every ferry route is classified: Stockton (priced as a bus), Manly (130-minute journey) or an ordinary Sydney ferry.
 * 2. Lists rail and metro stops whose names are not in the Opal distance table (their fares use an estimated distance).
 * 3. Plans some random journeys and prints the fare estimate with its parts, so you can compare them with the TfNSW
 *    Trip Planner or your Opal statement.
 * Opal's real charge cannot be fetched from here; this script only shows what the estimator would say.
 */
import { readFileSync } from 'node:fs';
import { TransitEngine } from '@transit/engine';
import type { Journey, Timetable } from '@transit/engine';
import { estimateJourneyFare, formatFare, isKnownRailStation, isManlyFerry, isStocktonFerry, serviceOf } from '@transit/fares';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? (process.argv[i + 1] as string) : fallback;
}
const clock = (sec: number): string => `${String(Math.floor(sec / 3600) % 24).padStart(2, '0')}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}`;

function localDate(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const file = arg('file', 'data/timetable.json');
const date = arg('date', localDate());
const samples = Number(arg('samples', '12'));
const timetable = JSON.parse(readFileSync(file, 'utf8')) as Timetable;

console.log(`Rail and metro route names in ${file}:`);
const groups = new Map<string, Set<string>>();
for (const r of timetable.routes) {
  if (r.mode !== 'rail' && r.mode !== 'metro') continue;
  const fake = { mode: r.mode, routeShortName: r.shortName } as Parameters<typeof serviceOf>[0];
  const key = `${r.mode} -> ${serviceOf(fake)}`;
  if (!groups.has(key)) groups.set(key, new Set());
  groups.get(key)!.add(r.shortName || '(no short name)');
}
for (const [key, names] of groups) console.log(`  ${key}: ${[...names].sort().join(', ')}`);

// 1b. Ferry routes: the Stockton Ferry is priced as a bus and the Manly Ferry has a 130-minute journey (docs/opal-fares.md).
const ferryKinds = new Map<string, Set<string>>();
for (const p of timetable.patterns) {
  const route = timetable.routes[p.routeIndex];
  if (!route || route.mode !== 'ferry') continue;
  const a = timetable.stops[p.stops[0]!]!;
  const b = timetable.stops[p.stops[p.stops.length - 1]!]!;
  const fake = { mode: 'ferry', routeShortName: route.shortName, from: { name: a.name, lat: a.lat, lon: a.lon }, to: { name: b.name, lat: b.lat, lon: b.lon } } as Parameters<typeof isManlyFerry>[0];
  const kind = isStocktonFerry(fake) ? 'Stockton (priced as bus)' : isManlyFerry(fake) ? 'Manly (130 min)' : 'ordinary Sydney ferry';
  if (!ferryKinds.has(kind)) ferryKinds.set(kind, new Set());
  ferryKinds.get(kind)!.add(`${route.shortName || '(no short name)'}: ${a.name} -> ${b.name}`);
}
console.log('\nFerry patterns by fare rule (check each ends up in the right group):');
for (const [kind, names] of ferryKinds) console.log(`  ${kind}:\n    ${[...names].sort().slice(0, 12).join('\n    ')}${names.size > 12 ? `\n    ... and ${names.size - 12} more` : ''}`);

// 2. Rail and metro stops whose names are not in the Opal distance table. Their fares fall back to an estimated distance.
const railRoutes = new Set(timetable.routes.map((r, i) => (r.mode === 'rail' || r.mode === 'metro' ? i : -1)).filter((i) => i >= 0));
const railStopIdx = new Set<number>();
for (const p of timetable.patterns) if (railRoutes.has(p.routeIndex)) for (const s of p.stops) railStopIdx.add(s);
const unmatched = [...railStopIdx].map((i) => timetable.stops[i]!.name).filter((n) => !isKnownRailStation(n));
const unmatchedNames = [...new Set(unmatched)].sort();
console.log(`\nRail and metro stops matched to the Opal distance table by name: ${railStopIdx.size - unmatched.length} of ${railStopIdx.size}.`);
if (unmatchedNames.length) console.log(`Not matched (${unmatchedNames.length} distinct names; first 40):\n  ${unmatchedNames.slice(0, 40).join('\n  ')}`);

const engine = new TransitEngine(timetable);
const random = mulberry32(2026);
const pick = () => timetable.stops[Math.floor(random() * timetable.stops.length)]!;
console.log(`\nSample fares for ${date} (adult). Compare with the TfNSW Trip Planner or an Opal statement:`);
let shown = 0;
for (let tries = 0; tries < samples * 40 && shown < samples; tries++) {
  const from = pick();
  const to = pick();
  const departAt = Math.round((6 + random() * 14) * 3600);
  const journeys: Journey[] = engine.plan({ origin: { lat: from.lat, lon: from.lon, name: from.name }, destination: { lat: to.lat, lon: to.lon, name: to.name }, date, departAt });
  const j = journeys[0];
  if (!j || !j.legs.some((l) => l.kind === 'transit')) continue;
  const fare = estimateJourneyFare(j, { date, passenger: 'adult' });
  const legs = j.legs.filter((l) => l.kind === 'transit').map((l) => (l.kind === 'transit' ? `${l.routeShortName || l.mode} ${clock(l.departSec)} ${l.from.name} -> ${l.to.name}` : '')).join(' | ');
  const parts = fare.parts.map((p) => `${p.group} band ${p.band + 1} ${p.period} ${p.baseCents}${p.transferDiscountCents ? ` -${p.transferDiscountCents}` : ''}`).join(', ');
  console.log(`  ${formatFare(fare)}${fare.uncertain ? ' (range)' : ''}${fare.airportFeeCents ? ` + airport fee ${fare.airportFeeCents}c` : ''}  [${parts}]  ${legs}`);
  shown++;
}
