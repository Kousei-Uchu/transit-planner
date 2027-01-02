# Roadmap and priorities (single place for the order of work)

Written 8 December 2026 (v51) from every plan, milestone list and priority list that already existed (`STATUS.md` sections 4 to 6, `docs/architecture-plan.md` sections 10 and 12, `README.md`, and the feature specs). **Nothing here changes what the owner asked for.** Where the owner set an order or a priority the words are quoted from `docs/instructions-log.md`; every other ordering is marked *proposed* and is waiting for the owner (see `docs/open-questions.md`, Q1).

If another file disagrees with this one, fix the other file. `STATUS.md` keeps the build history; this file keeps the order and the status labels.

## 1. How to read it

- **IDs are labels, not an order.** Existing milestone IDs (M0 to M8, M5a, M5b) are unchanged. New ones continue the series (M5c, M9 to M14). The order is the priority list in section 3.
- **Status words:** *Done* (checked by the owner on real data), *Built, unverified* (code and unit tests exist, not run on real data, in a browser or on a device), *Specified* (a spec document, no code), *Idea* (written down, nothing researched beyond the notes in its document), *Sidelined* and *Deferred* (by owner instruction).
- **Who set the priority:** *owner* (quoted) or *proposed* (the assistant's suggestion, not yet confirmed).

## 2. Milestones

| ID | What | Status | Where | Priority set by |
|---|---|---|---|---|
| M0 | Engine proof: RAPTOR on real Sydney data, compared with the TfNSW Trip Planner | Done (3 Dec) | `STATUS.md` section 5 | proposed (agreed in use) |
| M1 | Web planner: map, results, data browser | Built, unverified (seen in a browser once, v19); v133 to v135: the data browser on the iPhone (timetable, live delays, alerts on stops and routes and an all-alerts page, "on the road now" runs, small maps), Swift not compiled; v136 and v137: route shape lines on those maps and on the journey and Follow maps; only your checks remain | `apps/web` | proposed |
| M2 | iPhone app, Expo and React Native, same engine | Built (first cut, v22), unverified; **Sidelined, not to be resumed; kept as a reference** | `apps/mobile` | owner: "Sideline the rest of m2"; 8 December: "go for that suggestion" (Q2) |
| M3 | Live delays, re-planning, service alerts | Built, unverified in a browser; first real-feed checks run | `docs/live-delays.md`, `docs/service-alerts.md` | proposed |
| M4 | Opal fare estimates | Built, unverified against real charges | `docs/opal-fares.md` | proposed |
| M5 | Live navigation: tracker core (v47) and web screen (v48) | Built, unverified in a browser or on a trip | `docs/navigation.md` | owner: "next!" / "next" |
| M5a | Vehicle view and notes (trains first) | Built, web first slice (v39), unverified in a browser; iPhone version built in v108 (vehicle-feed decoder that runs on the phone, bridge calls, notes file, screen, map arrows), tested in TypeScript, Swift not compiled; v129: other modes (buses, ferries, light rail: fleet number, vessel, model text, wheelchair room, notes on the fleet number), the last build item, so only your checks remain | `docs/vehicle-features.md` | owner (scope decisions); order proposed |
| M5b | Trip sharing | Specified; **Deferred** | `docs/trip-sharing.md` | owner: not a priority, wait until much later |
| M5c | Walking guidance: progress, human-style turn-by-turn, crossing safety | Specified; steps 1 to 3 built as pure logic (v50 progress; v59 manoeuvres, wording and crossing prompts), unit-tested, not yet used; v76: the walking graph keeps crossing kinds; v77: junction sides from the graph; v78: the graph keeps road class and bridge/tunnel per edge and junction counts skip footpaths and lanes; v79: implicit crossings (a road crossed with no crossing node); v80: street names kept per edge and spoken for slow streets ("turn left onto George Street"); v81: an unnamed sidewalk or footpath takes the name of the road beside it; v82: station entrances kept as landmarks ("turn left at the Eddy Avenue station entrance"). v83: parks, public buildings and lone entrances from a second download (Q34); v84: `npm run walk-guidance` prints a walk as the planner would say it; v85: rail crossings found from the graph; v86: slip lanes and shared paths; v87: busway crossings and roads with no footpath (every row of the 3.5 table the graph can supply is built); v88: the walking directions screen (web) and its session logic; v89: a way back when off the walk; v90: a "Next walk" button for the next walking leg; v91: made-up test positions in the panel. v126: crossing prompt settings on web and iPhone; v127: delivery, lead time and chime; v128: strength and timing settings; still needed: a run on real map data | `docs/walking-guidance.md` | owner: "Keep goin" |
| M6 | Community reports (needs a small hosted database) | Not started; **Deferred** (an "extras" feature) | `docs/architecture-plan.md` section 9 | owner: "deferred to way later. this is an \"extras\" feature, as I don't intend to go public for a while yet." |
| M7 | Personalised walking prediction | Slices 1 and 2 built (v67 logic, v68 web app), log-per-model rule built (v75), the web wiring unverified in a browser; iPhone bridge calls tested and Swift written, not compiled (v97); population model trainer built and tested on made-up walks (v97), no real training data and no model (Q35) | `docs/walking-prediction.md`; `docs/architecture-plan.md` section 8 | owner: order "M8, iphone app, M7, M6" |
| M8 | Multi-stop optimisation | Planner built (v62); web screen built (v65), unverified in a browser; iPhone screen built (v66), compiled and its tests pass on the phone (9 December) | `docs/multi-stop.md`; `docs/architecture-plan.md` section 10 | owner: order "M8, iphone app, M7, M6" |
| M9 | Native SwiftUI iPhone app (end goal): the interface first, on the existing TypeScript engine (option A); the Swift port of the engine (option B) delayed until closer to completion | Specified as a decision. Step 1, the engine interface, built in v63 (`packages/bridge`, section 5.1); step 2, the SwiftUI shell and golden cases, written in v64 (sections 5.2, 5.3), and step 3, the multi-stop screen, written in v66 (section 5.4), not yet compiled | `docs/ios-native-swiftui.md` | owner: "by the end of the project"; Q2 approved 8 December |
| M10 | Road and cycling navigation, split below | Specified; **to-do list only** | `docs/road-navigation.md` | owner: "put those on the to-do list" |
| M11 | Boating (marine navigation): powerboat first, with a boat profile entered by the user; sailing is X9 | Built in logic, unverified (v151 to v153 and v156: boat profile, live position and progress, planning on a water grid, areas, speed zones, tide, traffic, marks, turn rounding, re-route checks; no chart data or screen); the rest is specified | `docs/marine-navigation.md` | owner: "later"; Q9 answered 8 December |
| M12 | Rideshares | Idea | `docs/road-navigation.md` section 9 | owner: "later" |
| M13 | Flights | Idea | `docs/road-navigation.md` section 9 | owner: "maybe even flights later" |
| M14 | Music timed to the trip (Spotify) | Specified; last | `docs/music-sync.md` | owner: "AS A VERY LAST IMPLEMENTATION AND LOW PRIORITY FEATURE" |
| M15 | Saved trips: save a journey, open it later and re-plan it live (iPhone first, web too, per the platform rule) | Built in v99 (shared rules and tests, web screen, iPhone bridge and Swift), unverified in a browser or on a phone; Specified earlier; placement and no-sync accepted by the owner | `docs/saved-trips.md` | owner: "Yes to the saved trips" |
| M16 | Multi-person trips: how many adults, children or youths, concessions and seniors are travelling ("two adults, one senior and one youth"), and the total fare for everyone | Built in v117: the parser, the party fare and the bridge are tested in TypeScript; the iPhone "Who" sheet and totals are written, **not compiled**. Web screen built in v130 (steppers, typed sentence, totals; not run in a browser) | `packages/fares/src/party.ts`, `apps/ios/TransitPlanner/PartySheet.swift` | owner, 12 December |
| M17 | Places beyond stops: addresses, businesses, landmarks and people in Contacts in the From and To fields | Built in v117 for the iPhone (Apple Maps lookup and a Contacts source, each with a Settings switch), **not compiled**. Web built in v131 with OpenStreetMap's Nominatim, on request only (no Contacts on the web); not run in a browser | `docs/places-and-geocoding.md` | owner, 12 December |
| M18 | Live navigation session, the way Waze does it: Follow opens a full-screen navigating view and starts a session that shows on the Dynamic Island and lock screen | N1 (session and full-screen view) built in v118, compiled in the v119 run; N2 (Dynamic Island and lock screen) built in v120, compiled and run 13 Dec; Dynamic Island not yet seen on the phone; N3 not built. Replaces the old Follow screen | `docs/navigation-session.md` | owner, 12 December: "Follow is kind of missing the point" |

M10 split (all specified in `docs/road-navigation.md`, none built):

| ID | Part | Section |
|---|---|---|
| M10a | Driving guidance wording (references that need no close observation). Built, unverified (v138, logic only) | 2 |
| M10b | Lane awareness and the lane HUD, with the foresight rule. Built, unverified (v139, logic only) | 3 |
| M10c | Licence profiles and their limits (Learner, Red P, Green P, Full, International). NSW L, P and full built, unverified (v140, logic only); International not researched | 4 |
| M10d | Traffic awareness and prediction. Hazard reader and arrival-time basis built, unverified (v141, logic only); no prediction source | 5 |
| M10e | Driving preferences (avoid list). Rules and costs built, unverified (v142, logic only); avoided areas and preferred streets added in v150 (graph options, no map picker or screen) | 6 |
| M10f | Park and walk (find parking, prices, choice, booking links, drive then walk). Park&Ride list v144 to v187; drive then walk on the iPhone v200, unverified; prices and booking links not built | 7 |
| M10g | Cycling. Spec and costs built, unverified (v145, logic only) | `cycling.md` |
| M10h | Road graph and engine. Built, unverified (v146 graph, driving and cycling costs, least-cost route; v148 turn restrictions; v149 light waits, licence caps and tolled distance; logic only: no via-way or timed restrictions, tiles or real data) | 8 |
| M10i | (Built, unverified: trade logic v147, toll prices v178, both on the iPhone driving screen v182) Tolls: the toll cost of a driving route, and avoiding tolls as a cost against time (owner, 12 December: "I forgot to add tolls to the roadmap") | `trip-cost-comparison.md` section 1 |
| M10j | (Built, unverified: logic v147, web and iPhone screens v199; typed tolls and parking) Opal against driving: fuel, tolls and optional running costs, for the whole party (owner, 12 December: "unimportant, for when we start road nav work") | `trip-cost-comparison.md` section 2 |
| M10k | iOS road modes: driving, cycling and boating screens (mode picker, route, turn guidance, session) wired to the existing logic through `packages/bridge`; plan in `docs/ios-modes-plan.md` (v159). Not started; needs a road graph built from real OpenStreetMap data first | 7 |

Work that is not a milestone but has its own place in the order:

| ID | What | Status |
|---|---|---|
| X1 | Check what is already built against real data (`npm run pending-tests`) | Open; most of the items need the owner's key, browser or phone |
| X2 | Nightly timetable rebuild and download | Built (v43 to v46), partly run (download worked); redeploy hook and Vercel build written, not run (your checks, kept to the end) |
| X3 | Walking graph from OpenStreetMap | Built (v43, v44), run on a small box; replaced by the Q22 decision (X8); v217 uses the graph for iPhone access and egress walks |
| X8 | Walking times from our own formula, enriched with OpenStreetMap features (crossings, path shape, steps, gradients) and tested against the TfNSW Trip Planner | Built (v100 to v104); v217 uses it for iPhone access and egress walks with unfitted constants. Gradients need an elevation source; fit needs real walks. Owner, 8 December |
| X4 | Wider scope: the timetable widened beyond the Greater Sydney crop to all modes of public transport, including regional trains, coaches and regional buses, and modes whose sources are not found yet (Parramatta and Newcastle light rail, Manly Fast Ferry) | Regional trains, coaches and regional buses built in v124, not run on real feeds; other light rail and Manly Fast Ferry not built (`docs/ios-native-swiftui.md` section 8.1). Owner: "regional trains + coaches from day dot"; "It should support ALL modes of public transport" |
| X5 | Adaptive resource use: load data and size searches to what the device has (iPhone 11 lowest supported, iPhone 14 Pro main) | Specified (section 8.2), proposed design; not built. Owner: "dynamically handle resource usage relative to what's available to use" |
| X6 | Public data-only repository: the nightly workflow publishes the timetable and walking-graph files into a second, public repository; the app and `fetch-timetable` download from it with no token | Specified (`docs/ios-native-swiftui.md` section 7.1); not built. Owner: "just do a public repo i guess" |
| X7 | NSW TrainLink fare rules for regional trains and coaches (an "extras" feature). Until then those trips show "fare not estimated" with a link to the NSW TrainLink booking page | Researched, not built (v155): the official table is a maximum by "charging units" with no unit count per station, so any estimate would be wrong; see `docs/trainlink-fares.md`. Owner: "B as an \"extras\"" |
| X9 | Sailing in the boating mode (wind, tacking) | Built, unverified (logic v154 and v155: polar speed by wind angle, tacks round land, sail or motor; web and iPhone screens v199); an "extras" feature. Owner: "Sailing can be added later as an \"extras\"" |
| X10 | Adaptive traffic prediction for driving times: calendar data (school terms, public holidays, events, time of day and day of week) together with historic travel times and road data (road class, signals, known bottlenecks), instead of one fixed factor | Not started. Owner (27 Dec 2026): "flag adaptive traffic prediction using calendar data alongside historic data and road data as a later task". Rough fix in v165: every driving time is multiplied by 1.13 (`DEFAULT_TRAFFIC_FACTOR`), from five trips compared with a map app. Open questions: where historic travel times come from (TfNSW publishes some traffic data; a phone can also learn from its own drives, as walking pace does) |

## 3. Priority order

Items 1 to 4 are the order proposed on 7 December (`STATUS.md`, "Plan in priority order", v35), kept in the same relative order and confirmed by the owner on 8 December (Q24: "Sure I guess, I don't really mind too much."). The Tier 2 order and the place of M6 were set by the owner on 8 December (v52). Items marked *owner* use the owner's own words.

**Tier 1: current**
1. X1: finish checking what is already built against real data. (Sub-items a to e are in `STATUS.md`.)
2. M5a: vehicle view and notes. Web first slice built (v39) and the iPhone version built (v108, Swift not compiled); waiting for the browser and phone checklist items.
3. X2 and X3: nightly timetable and walking graph. Built; verification pending.
4. M5 live navigation, including **M5c walking guidance** (owner: "Keep goin. But don’t forget progress indication and turn by turn guidance"). **This is where work is now.** M5c order inside: path snapping and progress (built), manoeuvre builder and wording, crossing detection, then the iPhone-only audio steps (they wait for the SwiftUI app).

**Data scope.** X4 stays with X2 and X3 (Q28). **X5 and X6 are deferred until all navigation modes are done** (owner, 14 December: "defer X5 to way later once all nav modes have been sorted, ssame for X6"); read as after M10 to M13. This replaces the Q28 placement for those two.

**Tier 2: next (order set by the owner on 8 December: "M8, iphone app, M7, M6")**
5. M8: multi-stop optimisation. Planner logic built (v62, `docs/multi-stop.md`); web screen built (v65), waiting for the browser check "Several stops" in `scripts/pending-tests.sh`. iPhone screen written (v66), not compiled. 
6. The iPhone app (**where work is now**; the owner called it bare on 8 December, so an iPhone pass is under way: slice 1 map and journey card written in v69, slice 2 fares written in v70, slice 3 live delays written in v71, slice 3b service alerts written in v72, slice 4 follow this journey written in v73, slice 5 the visual pass written in v74 (the pass is complete as planned, none of it compiled), see `docs/ios-native-swiftui.md` section 5.5; step 1, the engine interface, built in v63; step 2, the SwiftUI shell, written in v64; step 3, the multi-stop screen, written in v66; both waiting for a build on the owner's Mac): the SwiftUI app (M9's interface) on the existing TypeScript engine (option A). The React Native app (M2) is not resumed and is kept as a reference. The Swift port of the engine is delayed until closer to completion and decided with iPhone 11 numbers (owner, 8 December, Q2: "go for that suggestion").
7. M7: personalised walking prediction. Slices 1 and 2 built (v67, v68), plus the log-per-model rule (v75; `docs/walking-prediction.md`); waiting for the browser check "Walking pace" in `scripts/pending-tests.sh`; next slices in its section 9.
7a. M15: saved trips (`docs/saved-trips.md`). Specified 9 December; placement (after M7) and no sync accepted by the owner ("Defaults? IDC").
7b. **v117, proposed placement (the owner has not set one):** M16 multi-person fares and M17 places beyond stops are built and wait for the compile and the phone; M18 navigation session is next after them (its first step, N1, needs no new Xcode target; N2 does). The owner called Follow "missing the point", so M18 is proposed ahead of other iPhone work.

**Tier 3: later, by the owner's words**
8. M9, the Swift port of the engine (option B): "by the end of the project", delayed until closer to completion. The SwiftUI interface itself is item 6.
9. M10 (road and cycling), M11 (boating), M12 (rideshares), M13 (flights, "maybe"). Owner: put on the to-do list and written down "rather than doing road and cycling based navigation work now". Order among them not set. *Proposed order: M10a to M10h before M11, because M10h's road graph work and the lessons from walking guidance carry over; M12 and M13 only if wanted.*

**Tier 4: deferred or last, by the owner's words**
10. M6: community reports, "deferred to way later", an "extras" feature (the owner does not intend to go public for a while). Its order against M5b is not set.
11. M5b: trip sharing. Owner asked for it to wait until much later.
12. M14: music timing. "AS A VERY LAST IMPLEMENTATION AND LOW PRIORITY FEATURE".
13. X7: NSW TrainLink fare rules, an "extras" feature (owner, 8 December). Its order against M6, M5b and M14 is not set.

**Not set by the owner:** the order inside Tier 3 (M10 to M13), and M6 against M5b. The Tier 2 order was set on 8 December (Q1).

## 4. Dependencies

- M5c audio steps (ducking, spoken prompts, haptics) need a native iPhone app, which is now the SwiftUI app (M9). A web page cannot do them.
- M5c crossing detection needs crossing and road tags kept in the walking graph (X3) and a rebuild of `walkgraph.bin`.
- M10 needs a road graph (M10h), which does not exist. M10b needs lane data from OpenStreetMap and live closures from a traffic source (M10d). M10f needs parking data that has not been sourced.
- M11 needs a depth and tide source that has not been found (`docs/marine-navigation.md`).
- M9 needs the engine interface written down first (`docs/ios-native-swiftui.md`, section 5). Q2 is answered: SwiftUI on the TypeScript engine first.
- M5b Level 2 needs the position layer M5 also needs (`docs/trip-sharing.md`, section 11).
- M6 needs a small hosted database, the one place the no-backend preference is expected to bend; M7 training data needs an opt-in path that implies a small server later (`docs/architecture-plan.md`, sections 8 and 9).
- Everything that needs a hosted piece is bounded by the owner's rule: no server if possible; GitHub Gists or repos to unify open data are allowed; a free Vercel or GitHub Pages function only "at a push".

## 5. The owner's standing rules (apply to every item above)

Quoted or summarised from `docs/instructions-log.md`; the log has the full wording.

- **Compact screens (owner, 12 December):** the screens felt "oversized and cramped", needing a lot of scrolling to see basic information, with information "nested behind views in views in views". Rule: each screen shows its key information without scrolling where it can, and puts it one level down at most. First pass in v117 (home, journey).
- No hosted backend; on-device engine; a small cached Vercel function for live feeds is the accepted exception.
- Oldest iPhone to support: iPhone 11, which is only the lowest the app must support; the main device is an iPhone 14 Pro (owner, 8 December). Private for now, maybe public later. Offline is ideal but not important.
- **Platform rule (owner, 9 December):** the iPhone app is the main interface and is designed first. The web version comes second and has every feature too. No feature may be missing from the iPhone app, and the web version never has something the iPhone app lacks, unless the owner explicitly says so. Where possible a feature is built and tested on the web first, because that needs no iPhone rebuild; the iPhone version follows and is not optional.
- **Progress page:** `docs/progress.html` is updated in every delivery, included in the zip, and returned separately as an artefact (owner, 9 December).
- Anything that needs the owner's key, browser or phone goes into `scripts/pending-tests.sh`, not into a separate request.
- New requests go into the spec first, the zip is returned, and only then does the next work start.
- Docs are never reorganised in a way that changes meaning or intent, and the original wording stays in `docs/instructions-log.md`.
- Be wise with token usage and workload, and avoid hand-writing the same code twice; where something must exist twice, make the second copy as mechanical as possible (owner, 8 December, Q2).
- The data repository is private and data-only. The app never carries a GitHub PAT; a custom token limited to that data is fine (owner, 8 December, Q3).

## Quality and automation (v110)

The iPhone app was redesigned (`docs/design.md`) and most of the hands-on checklist was automated (`docs/testing.md`): 13 browser tests, a SwiftUI screen test target with screenshots and accessibility audits, and `run-everything.txt`. What stays manual is listed at the end of `docs/testing.md`.
