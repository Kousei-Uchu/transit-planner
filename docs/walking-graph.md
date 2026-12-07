# Walking graph (OpenStreetMap), v43, map drawing v44

Goal: replace "straight line x 1.3 at 1.04 m/s + 100 s" with real walking routes, so walks to stops, platform changes
and stop-to-stop transfers follow actual paths, crossings and steps.

## Status

Built and unit-tested on hand-made fixtures (`packages/engine/test/walkgraph.test.ts`). Run by the owner on a small inner-city
box (7 and 8 Dec, see `STATUS.md` v43): 94% of stop pairs routed, and on 40 journeys against the TfNSW Trip Planner the graph was
not a clear win over the tuned baseline. **Decision (proposed, owner to confirm): journey timing keeps the baseline; the graph is
used only to draw walking legs on the map (v44).**

v44, web app: when `data/walkgraph.bin` exists, `npm run web` serves it at `/walkgraph.bin` and `npm run build-web` copies it into
the build. The map loads it once (`loadWalkRouter` in `packages/app-core/src/walk.ts`) and routes every walking leg on the device,
so nothing is sent to `routing.openstreetmap.de`. A walk the graph cannot route, or one longer than 3 x the straight line + 400 m
(the engine's rule), is drawn straight. Without the file (or if a host answers with a web page) the old public foot router is
used, and the page says which source is in use. Tests: `packages/app-core/test/walk.test.ts`. Not done: the iPhone app still
uses the public router; routing runs on the main thread (walks are short, so this should be fast, not measured on real data).

## Pieces

| Piece | What it does |
|---|---|
| `scripts/fetch-osm.sh` (`npm run fetch-osm`) | Downloads walkable ways for Greater Sydney from the public Overpass API in 0.1 degree tiles to `data/osm/`. Skips tiles already downloaded; re-run to retry failures. `BBOX="S W N E"` gives a small test area. |
| `packages/engine/src/walkgraph.ts` | `buildWalkGraph` (Overpass JSON to a compact graph), `serializeWalkGraph` / `deserializeWalkGraph` (binary `WGR1`), `WalkRouter` (snap + A*), `GraphWalkEstimator` (a `WalkEstimator` that falls back to the baseline). |
| `npm run build-walkgraph` | `data/osm/*.json` to `data/walkgraph.bin`. Needs a few GB of memory for all of Sydney. |
| `npm run check-walkgraph` | On real stops: how often the graph answers, graph time against the current baseline, path length against straight line, biggest disagreements, a few named walks. Run by `pending-tests.sh` when `data/walkgraph.bin` exists. |

## Model

- Walkable: footway, path, pedestrian, steps, cycleway, track, residential, living street, service, unclassified, tertiary,
  secondary, primary (and links), road, platforms. Trunk roads only when `foot=yes`. Excluded: motorways, `foot=no`,
  `access=no`, private ways, driveways.
- Undirected (one-way rules ignored). Steps cost 1.6 x. Traffic signals +20 s, marked crossings +8 s, entering the node.
- Query points snap to the nearest graph **node** within 250 m (so accuracy is about the node spacing), only in connected
  pieces of 40 or more nodes. The straight bit to the node is walked at the same speed.
- No route, or a route over 3 x straight line + 400 m, falls back to the baseline estimate: a journey never disappears.
- Defaults: 1.25 m/s, +40 s fixed per walk (finding the way). **Guesses, not tuned.**

## Known limits

- Station interiors: platform ways are included but concourses, lifts and underpasses mostly are not in OSM as walkable lines
  in a connected way, so platform-to-platform walks inside big stations may fall back to the baseline.
- Snapping to nodes, not to the nearest point on an edge, is crude on long straight ways with few nodes.
- No elevation, no weather, no accessibility routing (step-free), no personal speed.
- Memory: expect roughly 1 to 2 million nodes for Sydney; the binary should be tens of MB. Not measured.
- Licence: ODbL. Show "(c) OpenStreetMap contributors" wherever routes from this data are used. The map tiles already need it.

## Next steps (need real data)

1. `npm run fetch-osm` (try a small `BBOX` first), `npm run build-walkgraph`, `npm run check-walkgraph`. Send the output.
2. **Done (v43, first pass):** compare against the TfNSW Trip Planner: add a graph option to `compare-tp` and re-tune speed and fixed time (the tuned baseline
   numbers do not carry over).
3. **On hold by the v43 decision** (only if a larger comparison shows the graph times better): load `walkgraph.bin` in the web worker and pass `GraphWalkEstimator` as `walkEstimator` and `transferWalkEstimator`.
4. **Done in v44:** draw walking legs along the routed path (`WalkRouter.walk(...).path`) instead of the straight/proxy line.
5. Publish `walkgraph.bin` in the nightly release only if it changes rarely (OSM changes slowly: monthly is plenty).
