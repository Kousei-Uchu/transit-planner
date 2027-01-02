# Walking graph (OpenStreetMap), v43, map drawing v44

**v220:** on iPhone, first and last walks use the footpath estimator in the search. Changes between stops are searched with the formula, and only those in the journeys found are checked on footpaths, then searched again. Platforms of one station keep the formula.

Goal: replace "straight line x 1.3 at 1.04 m/s + 100 s" with real walking routes, so walks to stops, platform changes
and stop-to-stop transfers follow actual paths, crossings and steps.

## Status

Built and unit-tested on hand-made fixtures (`packages/engine/test/walkgraph.test.ts`). Run by the owner on a small inner-city
box (7 and 8 Dec, see `STATUS.md` v43): 94% of stop pairs routed, and on 40 journeys against the TfNSW Trip Planner the graph was
not a clear win over the tuned baseline. **Decision (proposed, owner to confirm): journey timing keeps the baseline; the graph is
used only to draw walking legs on the map (v44).**

**Plain version (asked again 8 December, owner: "I don't understand, explain further"):** the planner has to guess how long each walk takes. Method 1, the tuned formula: straight-line distance, times 1.3 because streets are not straight, at 1.04 m/s, plus 100 s for finding the way; tuned until the times matched the TfNSW Trip Planner. Method 2, the street graph: real footpaths, crossings and steps from OpenStreetMap. Method 2 sounds better, but on the first test (94% of stop pairs routed, 40 journeys against the TfNSW Trip Planner) it was not clearly better, because the graph has gaps (it falls back to the formula there) and the formula was tuned against the same TfNSW answers. So the proposal is: planning keeps the formula; the graph does what the formula cannot, drawing the real path and, later, the turn-by-turn walking guidance. A side effect: the planned walking time and the time the guidance finds on real streets can differ a little. Options: A (the proposal), B (use the graph time whenever it finds a route, formula otherwise: patchy, harder to compare with TfNSW), or A now and re-test on a bigger area later (already the plan, section 2, item 3).

v44, web app: when `data/walkgraph.bin` exists, `npm run web` serves it at `/walkgraph.bin` and `npm run build-web` copies it into
the build. The map loads it once (`loadWalkRouter` in `packages/app-core/src/walk.ts`) and routes every walking leg on the device,
so nothing is sent to `routing.openstreetmap.de`. A walk the graph cannot route, or one longer than 3 x the straight line + 400 m
(the engine's rule), is drawn straight. Without the file (or if a host answers with a web page) the old public foot router is
used, and the page says which source is in use. Tests: `packages/app-core/test/walk.test.ts`. Not done: the iPhone app still
uses the public router; routing runs on the main thread (walks are short, so this should be fast, not measured on real data).

## Decision, Q22 (owner, 8 December 2026): our formula, boosted by OpenStreetMap

This replaces the v43 proposal that timing keeps the baseline and the graph only draws. The owner chose option A in a wider form: "it uses our formula, but considers OSM data like crossings, actual path shapes, gradients (inclines/declines), stairs, so on and so forth ... using OSM to boost the accuracy and situational awareness of our own formulas."

What that means in practice (work item X8; engine code and tests built in v100, **not run on real data, not wired into the app**):

- **The formula stays the base and the fallback.** Where the graph cannot route a walk (gaps, station interiors), the tuned formula is used as now, so a journey never disappears.
- **Where the graph can route, the walk is costed from the real path**, piece by piece: path length instead of straight line x 1.3; steps (OpenStreetMap `highway=steps`, with `step_count` and `incline` where tagged); signalled and marked crossings with a wait; surface, and other tags that slow a walk.
- **Gradients need elevation.** OpenStreetMap rarely tags `incline`, so slopes need a height source (a digital elevation model). **None has been chosen or its licence checked**; candidates to research when X8 starts: NSW government elevation data, and the global open elevation sets. Slope would feed a walking-speed rule (Tobler's hiking function is the usual starting point, to be tested for city footpaths).
- **Calibrate and test, do not guess.** The first test (v43) found the graph with guessed constants was not clearly better than the tuned baseline. The enriched model must be tuned and compared against the TfNSW Trip Planner on a larger and more varied area than 40 inner-city journeys, and any extra factor kept only if it improves the match. The risk to watch is fitting the model to TfNSW's own answers rather than to real walking.
- **Assistant's note:** if the TfNSW Trip Planner does not model gradients or crossing waits, a more physically accurate time will disagree with it. That is a reason to compare against real walks (the owner's own) as well, not a reason to leave the features out.

### X8 as built (v100)

- `packages/engine/src/walkfeatured.ts`: `FeaturedWalkEstimator` takes the tuned baseline's time and adds four corrections for what the real path has: `path` (real length instead of straight line x 1.3), `steps` (1.6 x on steps), `crossings` (waits by crossing kind, less the waits the baseline's fixed time is assumed to include), `gradient` (Tobler's function, only with an `ElevationSource`). A walk the graph cannot route, or under 15 m, gets the baseline's own answer. The result is kept between 0.6 and 2.5 x the baseline.
- **Every constant is a guess**: crossing waits (signals 20 s, zebra 5 s, marked 8 s, others 6 to 10 s), 4 crossings per km and 12 s mean wait assumed to be inside the baseline's 100 s, the Tobler constants, the clamp. Nothing was tuned on real walks.
- **Gradients: no height source is bundled.** None has been chosen or licence-checked (NSW government elevation data and global open sets are still to research). Without one the gradient feature is zero.
- `fitFeatureWeights` and `npm run fit-walk-features -- --walks data/walks.csv`: given walks with a known time (`fromLat,fromLon,toLat,toLon,actualSec`), it adds one feature at a time and keeps it only if it cuts the error on walks held back (at least 2%). At least 60 routed walks are required; fewer is refused. Tested on made-up walks only. With TfNSW answers as the target it can only learn TfNSW's habits; use the owner's recorded walks where possible.
- `npm run check-walk-features` (v103, run by `pending-tests.sh` when `data/walkgraph.bin` exists): on real stop pairs, how many walks route, the spread of each correction in seconds, boosted against baseline time, how many hit the clamp, the biggest changes. No elevation. Never run.
- `npm run compare-tp -- --walk-graph data/walkgraph.bin --walk-featured` (v104) plans the same journeys with the feature-boosted estimator (access walks and changes between stops) so it can be scored against the TfNSW Trip Planner next to a plain run. This is the only switch; it needs your TfNSW key and the graph, and has never been run. Run both a baseline run and a featured run on the same seeds and keep the featured model only if it scores better (and see the Q22 note about fitting to TfNSW).
- v217 (2 January 2027): the iPhone bridge uses this estimator for walks to the first stop and from the last once `walkgraph.bin` is loaded, because the formula showed 111 m for a walk the guidance measured at 317 m. It went in **before a real fit**, as the next task announced after v216. Changes between stops stay on the formula (the engine computes all of them at start-up), and the web app and the engine's default are unchanged. To undo it, remove `footpathWalk` in `packages/bridge/src/index.ts`.

### Elevation sources (researched 9 December 2026; nothing downloaded or chosen)

Findings from the publishers' own pages. The owner has not picked one.

| Candidate | Resolution and kind | Licence as published | Notes |
|---|---|---|---|
| NSW Spatial Services DEM (Foundation Spatial Data Framework) | 1 m or 2 m from LiDAR where flown, 5 m from photogrammetry elsewhere; a **bare-earth** model (buildings and trees removed). A statewide 5 m product is built from both. | Creative Commons Attribution (3.0 Australia on the product sheet; the Spatial Services site says 4.0). Attribution wording they ask for: "(c) State of New South Wales (Spatial Services, a business unit of the Department of Customer Service NSW)". Some portal pages say "licence not specified", so **confirm the version before shipping**. | On-demand download from the Geoscience Australia ELVIS platform in 2 km x 2 km tiles, and web services. The older GDA94 service is being retired in favour of GDA2020. |
| Copernicus DEM GLO-30 | 30 m, global; a **surface** model (includes buildings and trees). | Free licence for the general public; credit "(c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA" and a no-liability sentence when distributed. | Fallback if NSW tiles are awkward. Heights above EGM2008. |

Assistant's reading, not a decision: the NSW DEM is the better fit (finer, and bare earth, so a footpath beside a tall building is not read as a cliff), and it is the same state source the owner named. The catches: it must be cut to the walking area and turned into a grid (`GridElevation`, `packages/engine/src/elevationgrid.ts`, built in v101 and tested on made-up grids), and no reader for the GeoTIFF tiles exists yet. At 5 m cells, a single 10 m footpath edge has a noisy slope, so slope is judged over stretches of at least 30 m (`gradientSpanM`, v102, a guess: tested on a made-up zigzag only; a longer span also averages away real short steep bits). Elevation changes the walk time only through the gradient feature, which the fit must still show helps.

## Pieces

| Piece | What it does |
|---|---|
| `scripts/fetch-osm.sh` (`npm run fetch-osm`) | Downloads walkable ways for Greater Sydney from the public Overpass API in 0.1 degree tiles to `data/osm/`. Skips tiles already downloaded; re-run to retry failures. `BBOX="S W N E"` gives a small test area. |
| `packages/engine/src/walkgraph.ts` | `buildWalkGraph` (Overpass JSON to a compact graph), `serializeWalkGraph` / `deserializeWalkGraph` (binary `WGR6`; `WGR1` to `WGR5` still load), `WalkRouter` (snap + A*), `GraphWalkEstimator` (a `WalkEstimator` that falls back to the baseline). |
| `npm run build-walkgraph` | `data/osm/*.json` to `data/walkgraph.bin`. Needs a few GB of memory for all of Sydney. |
| `npm run check-walkgraph` | On real stops: how often the graph answers, graph time against the current baseline, path length against straight line, biggest disagreements, a few named walks. Run by `pending-tests.sh` when `data/walkgraph.bin` exists. |

## Model

- Walkable: footway, path, pedestrian, steps, cycleway, track, residential, living street, service, unclassified, tertiary,
  secondary, primary (and links), road, platforms. Trunk roads only when `foot=yes`. Excluded: motorways, `foot=no`,
  `access=no`, private ways, driveways.
- From v76 each node also keeps its crossing kind (file format `WGR2`; the older `WGR1` files still load and simply have no crossing information). The kind does not change any time estimate, which still comes from the +20 s and +8 s above. A `walkgraph.bin` must be rebuilt (`npm run build-walkgraph`) to get crossings; **not run on real OpenStreetMap data**, so how many crossings Sydney really has mapped is unknown.
- From v78 each edge also keeps a code: a road class in the low four bits (unknown, path, service, pedestrian, local, collector, arterial, main, trunk, from the `highway` tag; a platform with no `highway` is a path) and a bridge bit and a tunnel bit (`bridge` or `tunnel` set to anything but `no`; `tunnel=building_passage` and `covered` do not count). File format `WGR3` holds the crossing array and then the edge codes; a file with edge codes must have crossings. The codes change no time estimate. They feed junction counting now (`docs/walking-guidance.md` section 4) and implicit crossings and grade separation later. `npm run build-walkgraph` prints the edges by road class and the bridge and tunnel counts. **Not run on real OpenStreetMap data**, and the file grows by one byte per directed edge (padded to four bytes). The size of the new file on real data has not been measured; the v43 file was 6.0 MB for 175,000 nodes.
- From v80 each edge also keeps the way's `name` tag (trimmed, spaces collapsed, cut at 80 characters): a table of the distinct names and one id per edge (16-bit, or 32-bit when there are more than 65,535 names). File format `WGR4` holds the crossing array, the edge codes and then the name block (name count, byte count, the ids, the name lengths, the UTF-8 text); names need edge codes and crossings. Ways with the same name share one table entry. No time estimate changes. `npm run build-walkgraph` prints how many distinct names there are and the share of edges that have one. **Not run on real OpenStreetMap data**; the share of named edges and the file's size are unknown. Sidewalks and footpaths often have no name.
- From v81 an unnamed footpath edge also keeps the name id and road class of the named road beside it, if one is found (rules in `docs/walking-guidance.md` section 4, numbers in `BESIDE_DEFAULTS`). File format `WGR5` adds, after the name block, one name id per edge (same width as the edge name ids) and one road-class byte per edge. Found with a grid of named road segments (about 50 m cells) during the build; 0.8 s for a synthetic 498,000-edge grid with sidewalks. `npm run build-walkgraph` prints how many footpath edges got a name and their share of unnamed footpath edges. No time estimate changes. **Not run on real OpenStreetMap data.**
- From v82 station entrance nodes on a walkable way (`railway=train_station_entrance` or `subway_entrance`) are kept as landmarks: file format `WGR6` adds, after the v81 arrays, a count, then the node indices (sorted), one kind byte each and one name id each (same width as the other name ids; names share the street name table). Only nodes of walkable ways are in the tiles, so a free-standing entrance is not found. `npm run build-walkgraph` prints the counts. **Not run on real OpenStreetMap data.**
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
