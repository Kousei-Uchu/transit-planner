# Test results: real-data runs

Newest run first. Each section says what ran, what passed, what failed, and what the result means for the project. Raw logs stay with the zip the run produced; the numbers here are copied from them.

---

## Run 2: 9 December 2026, v106 code (re-run of what failed or went stale)

**How it was run.** The pasted re-run command (`rerun-failed.txt`) on the owner's Mac, about 21:40 AEDT. It fetched only the missing OpenStreetMap tiles and the busway file, rebuilt the walking graph, re-ran the two walking graph checks and the live feed check, then ran the SwiftUI tests in the simulator and on the iPhone. The Trip Planner comparisons were not repeated (`COMPARE` not set).

**Result in one line.** Every step passed. The Swift tests ran for the first time: 63 tests on the iPhone, 0 failures. One warning remains: Sydney Trains live matching fell to 77 percent. `regionbuses` still answers 404.

### 1. Swift tests (first time they ran)

- On the iPhone: `** TEST SUCCEEDED **`, 63 tests, 0 failures. By file: FareTests 5, FollowTests 4, GoldenTests 3, JourneyInsightsTests 9, JourneyMapTests 5, LiveTests 7, MultiStopFormTests 17, MultiStopParityTests 1, PaceTests 4, SavedTripsTests 4, WalkGuideTests 4.
- In the simulator: the step passed. Its log holds only "Testing started" because the command ran with `-quiet`, so there are no per-test counts for it.

What it means: the v106 fix was the only compile problem, and the Swift code (app target and tests) now builds and passes on a real device. The parity test confirms the Swift multi-stop form logic gives the same answers as the shared TypeScript on the golden cases. These tests cover logic, not screens: the iPhone 11 checks in `pending-tests.log` (timings, map, fares, live delays, walking) are still the owner's.

### 2. Street data and walking graph

- OSM tiles: the 5 missing tiles downloaded, 0 failed, so all 96 are on disk. The `-33.8,150.7` tile (western Sydney) is 13.9 MB; the `-34.1,151.3` tile is 287 bytes, which is open water with no walkable ways.
- Busway file fetched (451,018 bytes), so busway crossings are now mapped: 434, up from 180.
- Graph rebuilt from 96 tiles: 375,996 walkable ways, 2,120,779 nodes, 4,620,284 directed edges, 103.1 MB (was 91 tiles, 359,985 ways, 98.1 MB). Street names 42,969 distinct on 40 percent of edges. Bridges 15,213, tunnels 3,273.
- `check-walkgraph`: 35 stop pairs, the graph routed 95 percent (2 fell back to the baseline). Graph time divided by baseline: p10 0.64, median 0.81, p90 0.95; graph path divided by straight line: median 1.35. Unchanged from Run 1.
- `check-walk-features`: path correction median +17 s, steps 0 (3 walks with steps), crossings median -4 s, boosted divided by baseline median 1.0, no walks at the clamp. Unchanged from Run 1.

What it means: the two gaps from Run 1 are closed and the graph now covers all of Greater Sydney, including the western hole. The checks give the same answer as before, so the Run 1 reading stands: the corrections move times by seconds, and the baseline stays. `Central Station Platform 16 to Platform 24` still falls back (no route between platforms in the graph); that is a graph limit, not a regression. The Trip Planner comparisons were run on the 91 tile graph and not repeated; the baseline run does not use the graph for walking, so its result is unaffected, and the featured result would change only slightly.

### 3. Live feeds, second sample

| Feed | Trip id match | Stop ids known | Change from Run 1 |
| --- | --- | --- | --- |
| Sydney Trains | 77% (490 trips) | 90% | Down from 80% and 92%. **Now under the 80 percent warning line** |
| Metro, light rail (both), ferries | 100% | 100% | Same |
| Buses | 96% (1,511 trips) | 95% | Up from 95% and 93% |
| NSW Trains | 0% | 20% | Same; regional, not judged |
| Regional buses | n/a | n/a | HTTP 404 again |

What it means: Greater Sydney delays still work for every mode. Sydney Trains is a moving figure (80 percent, then 77 percent, about 100 minutes apart), and all 112 unmatched trips again have no service date in the feed, with 93 having no timetable trip even by a looser key. The cause is still not known. `regionbuses` has now failed twice a few hours apart, so it is probably not a short outage; the path matches TfNSW's published one, which is why no code change was made, but it should be checked on the TfNSW developer portal (the feed may need its own subscription or may have moved).

### 4. Next

1. Owner: compare the 12 sample fares with the Trip Planner or an Opal statement; do the iPhone 11 checks (they are what moves the app past "built, tested").
2. Sydney Trains trips with no service date. What the Run 2 log shows: of the 112 unmatched, none can be matched by the looser key (19 have several candidates, 93 none), and the closest timetable id differs from the feed's in two places, for example feed `KN81.959.153.16.N.2.93057459` against timetable `KN87.1247.153.128.N.2.93006345` (same run code family and direction, but a different second number, 959 against 1247, and a different last number). Matched trips all carry `959` in that place, so the feed is describing trips from a timetable version or service calendar that our timetable does not hold (or holds under the other number). This looks like an age or version gap between the downloaded timetable and the live feed, which matching rules cannot fix and should not guess at (a wrong match would show the wrong delay). **Check before changing code:** re-run `npm run check-live` right after a fresh `npm run fetch-timetable` (or the nightly rebuild); if the match rate rises, the cause is the timetable's age and nothing needs fixing. If it stays near 77 percent, send me the new log.
3. ~~Decide a stale-position cut-off for the vehicle view.~~ Already built: `STALE_FIX_SEC` is 600 s (`packages/realtime/src/vehicles.ts`), so a vehicle whose last fix is over 10 minutes old is listed but not drawn, and its text says so. The 50 old positions in the run are handled; no change needed (v109 correction: this item was wrongly listed as open).
4. Resolve `regionbuses` (portal check), or drop the feed if it is not offered.

---

## Run 1: 9 December 2026, v105 code (the first real-data run)

**How it was run.** One pasted command on the owner's Mac, 17:11 to 20:19 AEDT (about 3 hours). It fetched OpenStreetMap data, built the walking graph, ran `scripts/pending-tests.sh` (key set, `LIVE_URL` not set), compared walking models against the TfNSW Trip Planner, and ran the SwiftUI tests on the owner's iPhone. Xcode used the iPhoneOS 27.2 SDK; the phone ended in UDID `...31A01E`, team `HD264P8365`.

**Result in one line.** 28 checks passed, 1 failed, 2 skipped. The failure is one Swift compile error in a test file, which also stopped the on-device tests. It was fixed in v106 and passed in Run 2 (above).

### 1. What failed, and why

| Check | Result | Cause | State |
| --- | --- | --- | --- |
| SwiftUI app build and golden tests in the simulator | FAIL | `MultiStopParityTests.swift` line 17: an `await` inside `XCTUnwrap(...)`, whose argument is an autoclosure that cannot contain async calls | Fixed in v106 (the `await` moved to its own line). Passed in Run 2 |
| SwiftUI unit tests on the plugged-in iPhone | FAIL | The same error; the simulator and the phone build the same test target | Same fix. Passed in Run 2: 63 tests, 0 failures |

What it means: this is the first time the Swift code has met a compiler. The app target itself built, was code-signed for the phone and passed validation; only the test target stopped, on one line, and Swift reports one error per file at a time. No Swift test has run yet, so the 17 form tests, the golden tests and the others are still untried. Expect a few more small findings once the tests start running.

### 2. Skipped

- Deployed proxy answers and deployed alerts endpoint: `LIVE_URL` was not set. Not a failure. Set it to the Vercel proxy address to run them.

### 3. Passed: code and build

- Unit tests: 63 files, 786 tests, all passed. Typecheck clean. `npm audit`: 0 vulnerabilities. Web production build, proxy bundles and the proxy smoke tests passed.
- Synthetic benchmark: 200 queries, median 12.5 ms, p95 23.6 ms; with live re-planning, median 10.3 ms.

What it means: the code is in the state STATUS.md said it was. Nothing regressed between the sandbox and the owner's machine.

### 4. Passed: real timetable

- Six TfNSW schedule bundles downloaded and compiled: 201,604 trips, 32,820 stops, 6,027 routes, 12,767 patterns (all with a route shape), 13,916 trips dropped as outside the Greater Sydney crop. Binary timetable 24.9 MB. One pattern has overtaking trips (a known small timing caveat).
- Engine on the real timetable: 200 random stop-to-stop queries, 174 found a journey, median 51.6 ms, p95 83.4 ms, 302 MB heap. 200 night queries: 70 found a journey, and in 44 the best journey rides a previous-day run.

What it means: the planner is fast enough on real data (well under 0.1 s per query) and the previous-day search for night trips does real work. The 26 queries with no journey are random stop pairs, many far from any service; they have not been looked at one by one.

### 5. Live feeds (first run against real TfNSW feeds)

| Feed | Trip id match | Stop ids known | Note |
| --- | --- | --- | --- |
| Sydney Trains | 80% (529 trips) | 92% | 107 unmatched, all with no service date in the feed; 87 have no timetable trip even by a looser key |
| Metro | 100% | 100% | |
| Light rail (inner west, CBD) | 100% | 100% | |
| Buses | 95% (2,242 trips) | 93% | 121 unmatched, none cancelled, no looser match |
| Ferries (Sydney) | 100% | 100% | |
| NSW Trains | 0% | 20% | Regional, outside the crop; not judged. The timetable does not include regional trains |
| Regional buses | n/a | n/a | HTTP 404, see below |

What it means: live delays work end to end for every Greater Sydney mode. Sydney Trains sits exactly on the 80% warning line, so it is the one to watch. The unmatched trips have no service date, which makes them harder to match, and several have a different run-number segment from the closest timetable id; the cause is not known and is not guessed here.

**Regional buses 404.** The path in `packages/realtime/src/feeds.ts` (`/v1/gtfs/realtime/regionbuses/`, trailing slash) matches the path TfNSW publishes for the regional bus feed. TfNSW's own forum records the same 404 as a temporary fault on their side in 2021. No code change. It does not affect Greater Sydney, which is what the timetable covers. Re-run `check-live` later; if it still fails, ask on the TfNSW forum.

### 6. Service alerts and vehicles

- Alerts: 305 entities, all 305 matchable, none dropped. Of the ids they mention, 72% of routes (676 of 939), 34% of stops (33 of 96) and 7% of trips (6 of 81) are in the timetable. Many of the missing routes are regional (`4T.…`), so low numbers are expected; the 63 missing stop ids (for example 202727, 26401) have not been explained. Alerts that name only a missing route or stop will not show on a journey.
- Vehicles (Sydney Trains): 235 vehicles, trip ids on all, 196 of 235 (83%) match the timetable, label on 82%, occupancy on 39%. Position age: median 66 s, but 50 vehicles are older than 10 minutes (max over a day), so the vehicle view needs a stale-position cut-off.

### 7. Fares

694 of 696 rail and metro stops matched the Opal distance table by name. Unmatched: `Ranelagh House Station Platform 1` and `Robertson Bus 1`. The 12 sample fares have **not** been compared with the Trip Planner or an Opal statement; that is still the owner's check, and until it is done fares stay "built, not checked".

### 8. Walking graph (first build from real OpenStreetMap data)

- Built from 91 tiles: 359,985 walkable ways, 2,014,422 nodes, 4,390,976 directed edges, 98.1 MB, 20.3 s. 4,408 small disconnected pieces ignored for snapping.
- Crossings found: 403 rail, 2,174 uncontrolled, 23,274 signals, 42,834 unmarked, 10,315 marked, 4,823 zebra, 180 busway. Bridges 14,932, tunnels 3,236. Street names: 41,729 distinct, on 40% of edges; 348,024 footpath edges (37% of the unnamed ones) took the name of the road beside them. Landmarks: 179 station entrances on walkable ways (89 named); from 86 landmark tiles, 4,627 parks, 1,706 public buildings and 16 more entrances.
- **Two gaps.** (a) The expected 96 tiles gave 91; the terminal showed at least three failing (`-34.1,150.9`, `-34.1,151.3`, `-33.8,150.7`). `fetch-osm.sh` skips tiles it already has, so re-running it fetches only the missing ones. The `-33.8,150.7` tile is likely inhabited western Sydney, so there is a hole in the graph there. (b) The busway file was missing (the build says so), so busway crossings come only from what the walking tiles hold. `fetch-busways.sh` needs a re-run.
- `check-walkgraph` (34 stop pairs 100 to 600 m apart): the graph routed 92% (3 fell back to the baseline: 2 with no path within 250 m of an end, 1 with no route). Graph time divided by baseline time: p10 0.64, median 0.81, p90 0.95. Graph path divided by straight line: median 1.35 (the baseline assumes 1.30). One named walk, `Central Station Platform 16 to Platform 24`, fell back because the graph has no route between platforms.
- `check-walk-features`: path correction median +17 s (p10 -82, p90 +137); steps correction 0 (only 3 of 34 walks had steps); crossings correction median -5 s; boosted divided by baseline median 1.0 (p10 0.8, p90 1.2); no walks hit the clamp.

What it means: the graph build works on the whole of Greater Sydney and the pipeline from OpenStreetMap to guidance data is real. On short walks the graph is quicker than the baseline (median 0.81), but the baseline is tuned to match TfNSW's walking times, so "quicker" is not "better". The feature corrections move times by seconds, not minutes, and steps barely matter on this sample. The constants are still guesses and no real walks exist to fit them.

### 9. Walking times against the TfNSW Trip Planner (seeds 1, 2, 3; 40 each; 2 to 15 km)

| Model | Compared | Within 5 min | Within 10 min | Median difference | Average bias | Worst |
| --- | --- | --- | --- | --- | --- | --- |
| Tuned baseline | 117 | 83 (71%) | 96 (82%) | 1.6 min | -0.6 min (early) | 30 min |
| Feature-boosted (X8) | 118 | 79 (67%) | 95 (81%) | 2.2 min | +2.4 min (late) | 42 min |

The baseline run uses `--area-only` (the graph only picks the same journeys; walking uses the baseline). The featured run boosted 269,055 walks and fell back to the baseline for 50,555. The compared counts differ by one journey (117 and 118), so the two runs are not strictly the same set.

What it means: **keep the baseline.** The featured model is slightly worse on every measure and leans late. This does not show the featured model is wrong about real walking, only that it is further from TfNSW's own estimate, which is what this test scores. The X8 switch-over stays off. Fitting on the owner's timed walks (`walks.csv`) is the test that could change this.

### 10. What this run did not cover

- The "Still needs your eyes" list at the end of `pending-tests.log` (browser checks, fares against Opal charges, train fronts, outdoor walking and following a journey, the walking directions screen on a walk, the nightly workflow).
- Deployed proxy checks, fitting on real walks, elevation.
- Any Swift test (see section 1).

### 10b. `run-everything` run, 12 December 2026 (v110 command, v112 project; results zip `transit-all-20261212-113023.zip`)

Run on the owner's Mac, 11:30 to 11:59 AEDT, no TfNSW key, phone "Demon child" (iPhone 14 Pro, iOS 27.2.1), team `HD264P8365`.

| Step | Result | Detail |
| --- | --- | --- |
| npm install, type check, unit tests, Chromium install | PASS | |
| Browser tests, test network (13) | PASS | the `VITE_LIVE_URL` fix of v112 worked |
| Browser tests, real timetable | PASS | including the accessibility scan |
| `pending-tests.sh` (quick) | FAIL | 11 passed, 2 failed: `npm audit` (Playwright below 1.55.1, 2 high) and the simulator golden tests (the 2 background mode tests) |
| Live feeds, alerts, vehicles, fares | SKIP | no key |
| SwiftUI screen tests, simulator (9) | 7 pass, 2 fail | `testPlanAJourneyAndOpenIt` and `testDarkMode`: the Steps card does not exist until scrolled to (a `List` builds only visible rows); a test fault, not an app fault |
| SwiftUI unit tests on the phone (69) | 67 pass, 2 fail | `BackgroundModesTests`: `UIBackgroundModes is []` |

Simulator timings (a Mac's, not a phone's): `testHomeScreenOpens` took 29 s and `testLaunchAndPlanningSpeed` 72 s in total, both including the timetable load and, for the second, typing two places. The log does not print the separate launch and planning figures; they are in the .xcresult. These are not the iPhone 11 numbers.

Accessibility audit (51 issues across home, results, saved trips, settings and several stops; collected, not failing): "Contrast failed" 16, "Contrast nearly passed" 20, "Dynamic Type font sizes are partially unsupported" 10, "Text clipped" 3, "Hit area is too small" 2 (counted from the exported attachments). The v110 audit lines named no element, so none could be fixed; from v113 each line names its element.

Fixed in v113: background modes (a real Info.plist entry), the two screen tests (scroll to Steps), Playwright (1.66.0, 0 vulnerabilities). **None of the Swift changes has been compiled or re-run.** The `Password:` prompt in the phone step is unexplained; the build signed with "Apple Development: Daniel McGovern" (team `HD264P8365`).

### 10c. `run-everything` run with a key, 12 December 2026 (v113 command and project; results zip `transit-all-20261212-135303.zip`)

Run on the owner's Mac, 13:53 to 14:13 AEDT, TfNSW key set, phone "Demon child".

| Step | Result | Detail |
| --- | --- | --- |
| npm install, type check, unit tests, Chromium install | PASS | |
| Browser tests, test network (13) | 12 pass, 1 fail | test 1 said "Live data updated": the key started the dev server's own live proxy |
| Browser tests, real timetable (13) | 10 pass, 3 fail | the same test 1, the alerts test (same cause), and the axe scan (alert status text 4.17:1) |
| `pending-tests.sh` (full, live feeds) | PASS | |
| SwiftUI screen tests, simulator (9) | PASS | v113 Steps-scroll fix confirmed |
| SwiftUI unit tests on the phone (69) | PASS | v113 background-modes fix confirmed |

Fixed in v114: `DEV_PROXY=0` on the no-live-data test server, the alert status text colour, and the iPhone accessibility items that name an element (see `STATUS.md`). Not re-run.

### 10d. `run-everything` run on v114, 12 December 2026 (results zip `transit-all-20261212-143835.zip`)

14:38 to 15:17 AEDT, key set. All 10 steps PASS: browser 13/13 on the test network and on the real timetable, screen tests 9/9, phone tests, full `pending-tests.sh`. Accessibility audit (collected): 67 lines (home 1, journey 28, results 11, saved trips 3, settings 14, several stops 10). Fixed by v114 and gone from the list: the disabled Plan journey button and the two Clear buttons. Still listed and not understood: contrast "failed" on text that should pass (times and fare on the results card), "nearly passed" on grey footers after `Theme.muted`, and Dynamic Type flags on step rows that use text styles.

### 10e. `run-everything` run on v116, 12 December 2026 (results zip `transit-all-20261212-155842.zip`)

15:58 to 16:18 AEDT, key set. All 10 steps PASS: browser 13/13 on both networks, screen tests 9/9, phone tests, full `pending-tests.sh`. The restyled Follow, several-stops and walking screens compiled and their tests pass. Not run: the new v117 code.

### 11. Next, in order

1. Re-run what failed or went stale (command in the v106 reply): the missing OSM tiles, the busway file, the walking graph and its two checks, then the simulator and phone Swift tests.
2. Send back the first lines containing `error:` from any new Swift failure.
3. Compare 12 sample fares with the Trip Planner (owner).
4. ~~Decide on a stale-position cut-off for vehicles~~ (already built at 600 s, see Run 2), and look at the Sydney Trains trips with no service date.
