# iOS driving, cycling and boating: plan (v159)

Status: the planning and guidance logic exists in `packages/app-core` (M10 road and cycling, M11 boating) and has unit tests on made-up maps. **None of it is reachable from the iPhone app**: `packages/bridge` exposes transit, fares, live, saved trips, notes, vehicles and walking only, and there is no Swift screen for another mode. It has also never run on a real road graph.

## What each mode already has (logic only)
- Driving: `roadGraph.ts` (turn restrictions, signals, licence speed caps, tolls, avoided areas), `drivingGuidance.ts` (three stages per manoeuvre), `drivingPrefs.ts`, `tripCost.ts`, `parking.ts`.
- Cycling: `cycling.ts` (safer or faster, footpath rule, pushing the bike).
- Boating: `marine.ts` (time-based plan, speed zones, tide, marks, re-route), `marineSession.ts` (dead reckoning, progress), `sailing.ts` (polars, first slice).

## Order of work, each step small enough to check on the Mac
1. **Road data (needs your Mac and a long download):** build `data/roadgraph.bin` from OpenStreetMap for Greater Sydney with a new `npm run build-roadgraph`, and a checker (`check-roadgraph`) that routes 10 known trips and prints distance and time to compare with a map app. Nothing else is trustworthy until this passes.
2. **Bridge methods:** `routeDrive`, `routeCycle`, `routeBoat` in `packages/bridge` returning a plain path, steps, time and cost; unit tests in TypeScript; bump the bridge interface version.
3. **Swift models and one screen:** a mode picker next to the existing "One destination / Several stops" control (Transit, Drive, Cycle, Boat), a route screen reusing `JourneyView`'s map and step list, and a `RouteSession` that mirrors `NavigationSession` (location in, next step out). Compile and run the simulator tests after each.
4. **Guidance:** spoken and on-screen turns for driving and cycling, then marks and speed zones for boating, using the existing guidance logic and the Follow screen pattern.
5. **Real-world checks (yours):** drive, ride and boat a known trip; compare. Boating also needs the boat profile screen and charts data (open question: which charts source).

## Decisions (owner, 18 December 2026)
- Order: driving, then boating, then cycling.
- Boating data source: TfNSW (Maritime open data, as weekly downloadable files: the Maritime API was switched off on 18 November 2025: aids to navigation, speed zones, shallow water areas, towing and restricted zones). It has no point depth soundings, but its Shallow Water dataset has depth-contour polygons (`CONTOUR`), which may be enough to keep a boat with a known draught out of shallow water once the meaning of the numbers is confirmed (v162).
- Driving: full turn-by-turn from the first version (spoken and on screen, lane advice where the data has it).

## Decisions I still need from you
- Boating depth: use the TfNSW Shallow Water contour polygons to keep out of water shallower than your boat needs (decide once the contour meaning is confirmed), or add another depth source later?

## Step 2 design decision (v163): how driving runs on the phone
Measured (v162): the small inner-Sydney box (16 tiles) builds a graph of 518 thousand nodes and 913 thousand directed edges in 4 seconds on a Mac, and routes in well under a second. All of Greater Sydney is roughly 6 to 8 times that.
- **Problem:** `buildRoadGraph` bakes the user's preferences (toll avoidance, licence speed cap, signal delay, avoid and prefer lists) into each edge cost, so a prebuilt file would freeze them.
- **Recommended:** write a compact binary (`data/roadgraph.bin`) holding nodes (latitude, longitude), directed edges (to, metres, free-flow seconds, class, toll, signal, way id) and turn rules, and compute the cost when routing from the stored base values and the preferences. Needs: a serialiser and reader with a round-trip test, a build tool, then bridge methods `routeDrive` returning the path, manoeuvres and cost.
- **Alternative (not recommended):** ship the raw OpenStreetMap data and build on the phone at launch; slower to start and uses more memory.

**Built (v166):** the recommended design, in `packages/app-core/src/compactRoad.ts`, with `npm run build-roadgraph`. v167: it matched the plain graph on the real inner-Sydney tiles, and A* was added. v168: the bridge method `routeDrive`. v169: too slow with the compiler off (1.35 to 3.9 s), so landmarks were added. v170: skips bends while searching. Next: measure again, then turn-by-turn steps.
