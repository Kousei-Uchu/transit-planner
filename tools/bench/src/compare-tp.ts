/**
 * Compares our engine's journeys with the TfNSW Trip Planner on the same real timetable.
 *
 * Usage (key stays in this terminal's environment, never printed):
 *   export TFNSW_API_KEY=...
 *   npm run compare-tp                                  # 15 random journeys, today
 *   npm run compare-tp -- --count 20 --date 2026-12-08 --min-km 3 --max-km 25 --seed 7
 *   npm run compare-tp -- --seed 1,7 --count 15           # several seeds pooled into one comparison
 *   npm run compare-tp -- --sweep 60,120 --access 0,60,120 --walk-speed 1.3,1.04 --walk-fixed 0,100
 *                                                           # try every combination on the same journeys
 *   --xfer-speed 1.04 --xfer-fixed 0,50,100                # walking model for changes between stops only
 *   --same-stop 60,120,180                                 # minimum time to change vehicle without walking
 *   --max-access-m 1200                                      # how far the engine may walk to a first stop
 *   npm run compare-tp -- --walk-graph data/walkgraph.bin --min-km 2 --max-km 15 --walk-speed 1.25,1.1 --walk-fixed 0,40,80 --xfer-fixed 0,25
 *                                                           # walk along the OpenStreetMap graph (v43). Only stops inside the graph's area
 *                                                           # are used; --walk-speed / --walk-fixed / --xfer-fixed then tune the graph model
 *   npm run compare-tp -- --walk-graph data/walkgraph.bin --walk-featured --walk-speed 1.04 --walk-fixed 100
 *                                                           # X8 (v104): the tuned baseline plus OpenStreetMap corrections (path, steps, crossings) instead of the pure graph
 *                                                           # model. --walk-speed / --walk-fixed / --xfer-* set its baseline. Compare with the same run without --walk-featured.
 *   npm run compare-tp -- --walk-graph data/walkgraph.bin --area-only --walk-speed 1.04 --walk-fixed 100
 *                                                           # same journeys as a graph run, but baseline walking (for a fair comparison)
 *   npm run compare-tp -- --by-stop-id                 # send exact stop ids, not coordinates, to TfNSW
 *   npm run compare-tp -- --sweep 60,120,180,300        # re-score the same journeys with different
 *                                                       # minimum transfer times (seconds)
 *
 * For each random pair of real stops it asks both planners for a journey leaving at the same
 * time, then compares the earliest arrival and the lines used. Differences over 10 minutes are
 * listed in full so you can see which one is wrong. Raw responses are saved in data/tp-debug/.
 *
 * Caveats: the Trip Planner uses trackwork-adjusted timetables and its own walking model, and
 * we compare PLANNED times only. A few minutes' difference is expected, a big one is a lead.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Journey, Timetable } from '@transit/engine';
import {
  BaselineWalkEstimator, FeaturedWalkEstimator, GraphWalkEstimator, TUNED_TRANSFER_WALK_OPTIONS, TransitEngine, WalkRouter, deserializeWalkGraph, haversineMeters,
} from '@transit/engine';
import { parseTripResponse, tripUrl, type TpJourney } from './tp';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? (process.argv[i + 1] as string) : fallback;
}

function localDate(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const clock = (sec: number): string => {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${String(h % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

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

const ourLines = (j: Journey): string[] =>
  j.legs.flatMap((leg) => (leg.kind === 'transit' ? [leg.routeShortName] : []));
const tpLines = (j: TpJourney): string[] => j.legs.filter((l) => !l.isWalk).map((l) => l.label);

function ourSummary(j: Journey): string {
  return `${clock(j.departSec)} -> ${clock(j.arriveSec)} via ${ourLines(j).join(' > ') || 'walking only'}`;
}
function tpSummary(j: TpJourney): string {
  return `${clock(j.departSec)} -> ${clock(j.arriveSec)} via ${tpLines(j).join(' > ') || 'walking only'}`;
}

/** Where each side first boards, and any walk before it, to spot starting-point differences. */
function ourStart(j: Journey): string {
  const first = j.legs.find((leg) => leg.kind === 'transit');
  const walk = j.legs[0]?.kind === 'walk' ? ` after ${Math.round((j.legs[0].arriveSec - j.legs[0].departSec) / 60)} min walk` : '';
  return first ? `boards ${first.routeShortName} at ${clock(first.departSec)} from "${first.from.name}"${walk}` : 'no vehicle';
}
function tpStart(j: TpJourney): string {
  const index = j.legs.findIndex((leg) => !leg.isWalk);
  const first = j.legs[index];
  if (!first) return 'no vehicle';
  const before = index > 0 ? j.legs[0]! : undefined;
  const walk = before ? ` after ${Math.round((before.arriveSec - before.departSec) / 60)} min walk` : '';
  return `boards ${first.label} at ${clock(first.departSec)} from "${first.fromName}"${walk}`;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Case {
  from: Timetable['stops'][number];
  to: Timetable['stops'][number];
  departAt: number;
  theirs?: TpJourney;
  note?: string;
}

interface Score {
  deltas: number[];
  sameLines: number;
  noOurs: number;
  lines: string[];
}

/** Full leg-by-leg listing, used for journeys that differ a lot. */
function ourLegs(j: Journey): string {
  return j.legs
    .map((leg) =>
      leg.kind === 'walk'
        ? `      walk ${clock(leg.departSec)}-${clock(leg.arriveSec)} ${Math.round(leg.distanceM)} m`
        : `      ${leg.routeShortName} ${clock(leg.departSec)} ${leg.from.name} -> ${clock(leg.arriveSec)} ${leg.to.name}`,
    )
    .join('\n');
}
function tpLegs(j: TpJourney): string {
  return j.legs
    .map((leg) =>
      leg.isWalk
        ? `      walk ${clock(leg.departSec)}-${clock(leg.arriveSec)}`
        : `      ${leg.label} ${clock(leg.departSec)} ${leg.fromName} -> ${clock(leg.arriveSec)} ${leg.toName}`,
    )
    .join('\n');
}

/** TfNSW on-demand services (route names like D200) are not in the static timetable, so skip them. */
const isOnDemand = (j: TpJourney): boolean => j.legs.some((leg) => /^D\d{3}$/.test(leg.label));

function score(engine: TransitEngine, cases: Case[], date: string, verbose: boolean, maxAccessWalkM: number): Score {
  const result: Score = { deltas: [], sameLines: 0, noOurs: 0, lines: [] };
  cases.forEach((c, q) => {
    const label = `#${q + 1} ${c.from.name} -> ${c.to.name}, leaving ${clock(c.departAt)}`;
    if (!c.theirs) {
      result.lines.push(`${label}\n  TfNSW: ${c.note ?? 'no result'}\n`);
      return;
    }
    const ours = engine
      .plan({ origin: c.from, destination: c.to, date, departAt: c.departAt, maxAccessWalkM })
      .sort((a, b) => a.arriveSec - b.arriveSec)[0];
    if (!ours) {
      result.noOurs += 1;
      result.lines.push(`${label}\n  ours : none\n  TfNSW: ${tpSummary(c.theirs)}\n`);
      return;
    }
    const deltaMin = (ours.arriveSec - c.theirs.arriveSec) / 60;
    result.deltas.push(deltaMin);
    const same = ourLines(ours).join('>') === tpLines(c.theirs).join('>');
    if (same) result.sameLines += 1;
    // A journey that starts before the requested time means the search and the leg timing disagree (journey #12, 8 Dec).
    const early = ours.departSec < c.departAt - 30;
    const flag = early ? '  <-- STARTS BEFORE REQUESTED TIME' : Math.abs(deltaMin) > 10 ? '  <-- investigate' : '';
    result.lines.push(
      `${label}\n  ours : ${ourSummary(ours)} (${ours.transfers} changes)\n         ${ourStart(ours)}\n  TfNSW: ${tpSummary(c.theirs)}\n         ${tpStart(c.theirs)}\n` +
        `  arrival difference ${deltaMin >= 0 ? '+' : ''}${deltaMin.toFixed(0)} min (positive = we are later)` +
        `${same ? ', same lines' : ', different lines'}${flag}\n` +
        (flag ? `  our legs:\n${ourLegs(ours)}\n  TfNSW legs:\n${tpLegs(c.theirs)}\n` : ''),
    );
  });
  if (verbose) for (const line of result.lines) console.log(line);
  return result;
}

function summaryLine(setting: string, r: Score): string {
  if (r.deltas.length === 0) return `${setting}: nothing to compare`;
  const abs = r.deltas.map(Math.abs).sort((a, b) => a - b);
  const within = (m: number) => r.deltas.filter((d) => Math.abs(d) <= m).length;
  const median = abs[Math.floor(abs.length / 2)]!;
  const mean = r.deltas.reduce((a, b) => a + b, 0) / r.deltas.length;
  return (
    `${setting.padEnd(72)} compared ${String(r.deltas.length).padStart(2)}  within 5 min ${String(within(5)).padStart(2)}  ` +
    `within 10 min ${String(within(10)).padStart(2)}  median |diff| ${median.toFixed(1)}  ` +
    `average ${mean >= 0 ? '+' : ''}${mean.toFixed(1)} (negative = we are early)  worst ${abs[abs.length - 1]!.toFixed(0)}`
  );
}

async function main(): Promise<void> {
  const key = process.env.TFNSW_API_KEY;
  if (!key) {
    console.error('Set TFNSW_API_KEY in this terminal first: export TFNSW_API_KEY=...');
    process.exit(1);
  }
  const file = arg('file', 'data/timetable.json');
  const date = arg('date', localDate());
  const count = Number(arg('count', '15'));
  const minM = Number(arg('min-km', '3')) * 1000;
  const maxM = Number(arg('max-km', '30')) * 1000;
  const base = arg('tp-base', 'https://api.transport.nsw.gov.au/v1/tp');
  const seeds = arg('seed', '1').split(',').map(Number);
  const maxAccessWalkM = Number(arg('max-access-m', '1200'));
  const speeds = arg('walk-speed', '1.04').split(',').map(Number);
  const fixeds = arg('walk-fixed', '100').split(',').map(Number);
  // 'default' leaves the engine's own transfer walking and same-stop time in place.
  const sameStops = arg('same-stop', 'default').split(',');
  const xferSpeeds = arg('xfer-speed', 'default').split(',');
  const xferFixeds = arg('xfer-fixed', 'default').split(',');
  const byStopId = process.argv.includes('--by-stop-id');
  const accessList = arg('access', '0').split(',').map(Number)
  const sweep = arg('sweep', '60').split(',').map(Number);
  if (!sweep.every((n) => Number.isFinite(n) && n >= 0)) throw new Error('--sweep needs seconds, e.g. 60,180,300');

  const timetable = JSON.parse(readFileSync(file, 'utf8')) as Timetable;
  const graphFile = arg('walk-graph', '');
  // --area-only: use the graph file only to pick the same journeys (stops inside its area); walk with the normal baseline.
  const areaOnly = process.argv.includes('--area-only');
  // --walk-featured: with --walk-graph, walk with FeaturedWalkEstimator (X8) instead of GraphWalkEstimator.
  const featured = process.argv.includes('--walk-featured');
  if (featured && !graphFile) throw new Error('--walk-featured needs --walk-graph');
  const graph = graphFile ? deserializeWalkGraph(new Uint8Array(readFileSync(graphFile))) : undefined;
  // With a graph, only use stops well inside the area it covers.
  let pool = timetable.stops;
  if (graph) {
    let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
    for (let i = 0; i < graph.nodeCount; i++) {
      if (!graph.main[i]) continue;
      const la = graph.latMicro[i]! / 1e6, lo = graph.lonMicro[i]! / 1e6;
      if (la < minLat) minLat = la; if (la > maxLat) maxLat = la; if (lo < minLon) minLon = lo; if (lo > maxLon) maxLon = lo;
    }
    pool = timetable.stops.filter((p) => p.lat > minLat + 0.005 && p.lat < maxLat - 0.005 && p.lon > minLon + 0.005 && p.lon < maxLon - 0.005);
    console.log(`Walking graph: ${pool.length} stops inside its area (lat ${minLat.toFixed(2)}..${maxLat.toFixed(2)}, lon ${minLon.toFixed(2)}..${maxLon.toFixed(2)}).`);
    if (pool.length < 50) { console.error('Too few stops inside the graph area.'); process.exit(1); }
  }
  if (timetable.stops.length === 0) {
    console.error(`${file} has no stops. Re-run compile-gtfs first.`);
    process.exit(1);
  }
  mkdirSync('data/tp-debug', { recursive: true });

  // Phase 1: pick journeys and ask the Trip Planner once for each.
  const cases: Case[] = [];
  let skippedOnDemand = 0;
  for (const seed of seeds) {
  const random = mulberry32(seed);
  for (let q = 0; q < count; q++) {
    let from = timetable.stops[0]!;
    let to = timetable.stops[0]!;
    for (let attempt = 0; attempt < 200; attempt++) {
      from = pool[Math.floor(random() * pool.length)]!;
      to = pool[Math.floor(random() * pool.length)]!;
      const d = haversineMeters(from, to);
      if (d >= minM && d <= maxM) break;
    }
    const departAt = Math.round(((7 + random() * 12) * 3600) / 300) * 300;
    const c: Case = { from, to, departAt };
    cases.push(c);
    try {
      const response = await fetch(tripUrl(base, { lat: from.lat, lon: from.lon, stopId: from.id }, { lat: to.lat, lon: to.lon, stopId: to.id }, date, departAt, byStopId), {
        headers: { Authorization: `apikey ${key}`, Accept: 'application/json' },
      });
      const text = await response.text();
      writeFileSync(`data/tp-debug/trip-${seed}-${q + 1}.json`, text);
      if (!response.ok) {
        c.note = `HTTP ${response.status}: ${text.slice(0, 200)}`;
      } else {
        const all = parseTripResponse(JSON.parse(text), date).filter((j) => j.departSec >= departAt - 60);
        const parsed = all.filter((j) => !isOnDemand(j)).sort((a, b) => a.arriveSec - b.arriveSec);
        skippedOnDemand += all.length - parsed.length;
        const best = parsed[0];
        if (!best) c.note = 'no journey returned';
        // A journey starting hours later (often the next morning) means nothing was running soon.
        else if (best.arriveSec - best.departSec > 5 * 3600) c.note = `ignored, implausibly long (${tpSummary(best)})`;
        else if (best.departSec - departAt > 4 * 3600) c.note = `nothing soon, first journey leaves ${tpSummary(best)} (next service)`;
        else c.theirs = best;
      }
    } catch (error) {
      c.note = `request failed: ${(error as Error).message}`;
    }
    await sleep(300); // stay well under 5 requests a second
  }
  }
  const asked = cases.filter((c) => c.theirs).length;
  console.log(
    `Comparing ${cases.length} journeys on ${date} (${new Date(date).toDateString()}); TfNSW gave a usable answer for ${asked}` +
      (skippedOnDemand > 0 ? ` (${skippedOnDemand} on-demand options ignored)` : '') +
      '\n',
  );

  // Phase 2: score our engine against those answers, once per transfer-time setting.
  const summaries: string[] = [];
  const runs: { name: string; result: Score }[] = [];
  for (const minTransferSec of sweep) {
    for (const accessBufferSec of accessList) {
      for (const speedMps of speeds) {
        for (const fixedSec of fixeds) {
          for (const xs of xferSpeeds) {
            for (const xf of xferFixeds) {
              for (const ss of sameStops) {
                let graphEst: GraphWalkEstimator | undefined;
                let graphXfer: GraphWalkEstimator | undefined;
                if (graph && !areaOnly && !featured) {
                  const router = new WalkRouter(graph, { speedMps });
                  graphEst = new GraphWalkEstimator(router, new BaselineWalkEstimator({ speedMps: 1.04, fixedSec: 100 }), { fixedSec });
                  graphXfer = new GraphWalkEstimator(router, new BaselineWalkEstimator(TUNED_TRANSFER_WALK_OPTIONS), { fixedSec: xf === 'default' ? 25 : Number(xf) });
                }
                let featEst: FeaturedWalkEstimator | undefined;
                let featXfer: FeaturedWalkEstimator | undefined;
                if (graph && !areaOnly && featured) {
                  const router = new WalkRouter(graph, { speedMps });
                  featEst = new FeaturedWalkEstimator(router, { baseline: { speedMps, fixedSec } });
                  featXfer = new FeaturedWalkEstimator(router, {
                    baseline: {
                      speedMps: xs === 'default' ? TUNED_TRANSFER_WALK_OPTIONS.speedMps : Number(xs),
                      fixedSec: xf === 'default' ? TUNED_TRANSFER_WALK_OPTIONS.fixedSec : Number(xf),
                    },
                  });
                }
                const transferWalkEstimator =
                  featXfer ??
                  graphXfer ??
                  (xs === 'default' && xf === 'default'
                    ? new BaselineWalkEstimator(TUNED_TRANSFER_WALK_OPTIONS)
                    : new BaselineWalkEstimator({
                        speedMps: xs === 'default' ? TUNED_TRANSFER_WALK_OPTIONS.speedMps : Number(xs),
                        fixedSec: xf === 'default' ? TUNED_TRANSFER_WALK_OPTIONS.fixedSec : Number(xf),
                      }));
                const engine = new TransitEngine(timetable, {
                  minTransferSec,
                  sameStopTransferSec: ss === 'default' ? undefined : Number(ss),
                  accessBufferSec,
                  walkEstimator: featEst ?? graphEst ?? new BaselineWalkEstimator({ speedMps, fixedSec }),
                  transferWalkEstimator,
                });
                const result = score(engine, cases, date, false, maxAccessWalkM);
                const name =
                  (graph && !areaOnly ? (featured ? `FEATURED ` : `GRAPH `) : '') + `xfer ${minTransferSec} same-stop ${ss} acc ${accessBufferSec} spd ${speedMps} fix ${fixedSec}` +
                  ` | xspd ${xs} xfix ${xf}`;
                runs.push({ name, result });
                summaries.push(
                  summaryLine(name, result) + `  same lines ${result.sameLines}/${result.deltas.length}` +
                    (featEst && featXfer ? `  featured walks ${featEst.counts.boosted + featXfer.counts.boosted} boosted, ${featEst.counts.fallback + featXfer.counts.fallback} baseline` : '') +
                    (graphEst && graphXfer ? `  graph walks ${graphEst.counts.routed + graphXfer.counts.routed} routed, ${graphEst.counts.fallback + graphXfer.counts.fallback} fallback` : ''),
                );
              }
            }
          }
        }
      }
    }
  }
  // Show the journeys for the best setting: most within 5 min, then within 10, then smallest bias.
  const within = (r: Score, m: number) => r.deltas.filter((d) => Math.abs(d) <= m).length;
  const bias = (r: Score) => Math.abs(r.deltas.reduce((a, b) => a + b, 0) / Math.max(1, r.deltas.length));
  const best = [...runs].sort(
    (a, b) => within(b.result, 5) - within(a.result, 5) || within(b.result, 10) - within(a.result, 10) || bias(a.result) - bias(b.result),
  )[0];
  if (best) {
    console.log(`Journeys for the best setting (${best.name}):\n`);
    for (const line of best.result.lines) console.log(line);
  }
  console.log('Summary');
  for (const line of summaries) console.log(`  ${line}`);
  if (asked === 0) console.log('\nNo journey could be compared. Check data/tp-debug/trip-1.json and send it to me.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
