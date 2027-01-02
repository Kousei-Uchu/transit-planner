/**
 * Replays on the real data what the screenshot run does (v217): stands where scripts/ios-report.sh puts the simulator,
 * plans to Parramatta Wharf, and for each walk of the first transit journey prints what the planner says, what the
 * guidance routes, and what the guide answers to a first position fix at the start. Also times a plan with and without
 * footpath walking. scripts/ios-report.sh runs it with `node --jitless`, which is closer to the iPhone's JavaScript
 * engine (no just-in-time compiler) than a normal run, though still a Mac's processor.
 */
import { readFileSync } from 'node:fs';
import {
  FeaturedWalkEstimator, TUNED_WALK_OPTIONS, TransitEngine, WalkRouter, decodeTimetable, deserializeWalkGraph, haversineMeters, personalisedWalking,
} from '@transit/engine';
import { INITIAL_GUIDE_STATE, startWalkGuide, stepWalkGuide } from '@transit/app-core/src/walkGuidance';

/** The simulator position set by scripts/ios-report.sh. Keep the two in step. */
const HERE = { lat: -33.883, lon: 151.2067 };

const timetable = decodeTimetable(new Uint8Array(readFileSync('data/timetable.bin')));
const router = new WalkRouter(deserializeWalkGraph(new Uint8Array(readFileSync('data/walkgraph.bin'))));

const wharf = timetable.stops.find((s) => /parramatta.*wharf/i.test(s.name));
if (!wharf) { console.log('No Parramatta wharf in the timetable.'); process.exit(0); }

const now = new Date();
const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
const query = { origin: { ...HERE, name: 'My location' }, destination: { lat: wharf.lat, lon: wharf.lon, name: wharf.name }, date, departAt: 13 * 3600 + 40 * 60 };

const featured = new FeaturedWalkEstimator(router, { baseline: TUNED_WALK_OPTIONS });
const engineWith = (access?: FeaturedWalkEstimator): TransitEngine => {
  const { walk, transferWalk } = personalisedWalking(access ? { access } : {});
  return new TransitEngine(timetable, { walkEstimator: walk, transferWalkEstimator: transferWalk, ...(access ? { transferCheckEstimator: walk } : {}) });
};

for (const [label, engine] of [['formula only', engineWith()], ['footpath walking', engineWith(featured)]] as const) {
  const started = Date.now();
  const journeys = engine.plan(query);
  const first = Date.now() - started;
  const again = Date.now();
  engine.plan(query);
  console.log(`Plan, ${label}: ${journeys.length} journeys, ${first} ms the first time, ${Date.now() - again} ms the second.`);
}

// 13:40 and the time now, which is what the screenshots show (v220).
for (const departAt of [query.departAt, now.getHours() * 3600 + now.getMinutes() * 60]) {
const journey = engineWith(featured).plan({ ...query, departAt }).find((j) => j.legs.some((l) => l.kind === 'transit'));
console.log(`\n== Leaving at ${Math.floor(departAt / 3600)}:${String(Math.floor(departAt / 60) % 60).padStart(2, '0')}`);
if (!journey) { console.log('No transit journey found.'); continue; }

for (const leg of journey.legs) {
  if (leg.kind !== 'walk') continue;
  const straight = Math.round(haversineMeters(leg.from, leg.to));
  console.log(`\nWalk: ${leg.from.name} to ${leg.to.name}`);
  console.log(`  from ${leg.from.lat.toFixed(6)},${leg.from.lon.toFixed(6)}  to ${leg.to.lat.toFixed(6)},${leg.to.lon.toFixed(6)}`);
  console.log(`  straight ${straight} m, planned ${leg.distanceM} m`);
  const walk = router.walk(leg.from, leg.to);
  if (!walk) { console.log('  guidance: no footpath route'); continue; }
  const guide = startWalkGuide(walk);
  const { view } = stepWalkGuide(guide, INITIAL_GUIDE_STATE, { lat: leg.from.lat, lon: leg.from.lon, accuracyM: 5, tSec: 0 });
  const end = walk.path[walk.path.length - 2]!;
  console.log(`  guidance: ${Math.round(walk.distanceM)} m over ${walk.path.length} points, ${guide.manoeuvres.length} steps; ends ${Math.round(haversineMeters(end, leg.to))} m from the destination on the map`);
  console.log(`  first fix at the start: ${view.status}, ${Math.round(view.leftM)} m left of ${Math.round(view.totalM)}`);
}
}
