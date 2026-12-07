# Sydney Multimodal Journey Planner: Architecture Plan (v2, no-server design)

Status: v2. Replaces v1. Changes: no hosted backend, no OpenTripPlanner, no Valhalla, React Native + TypeScript with one shared engine.

Tags: **[Fact]** well established, **[Assumption]** needs checking in Phase 0, **[Recommendation]** my opinion, **[Open]** unresolved.

---

## 1. Core decisions

| Decision | Choice | Why |
|---|---|---|
| Backend | None. Static files plus one tiny Vercel function | No server cost or upkeep |
| Public transport routing | Own RAPTOR engine in TypeScript, running on device | OpenTripPlanner needs a big JVM server, so it is out |
| Shared code | One TypeScript `engine` package used by iOS and web | The reason React Native beats Swift here |
| iOS app | React Native + Expo (development build) | Shares the engine with the web app |
| Web app | React + Vite | Desktop-first layout, same engine |
| Timetable data | Compiled nightly by a script into a compact static file | Raw GTFS is far too big for a phone |
| Live data | Direct from TfNSW, via one cached Vercel function | Keeps the key off the phone, avoids rate limits |
| Walking model | Baseline rules now, on-device ML later | Matches the spec, stays private |
| Fares | On-device module with versioned rule data | Works offline |
| Community reports | Last phase, needs a small hosted database | The only part that truly needs a server |

[Recommendation] The TfNSW Trip Planner API is useful as a **test oracle**: compare our engine's journeys against it to catch bugs. It should not be the product's routing source, because it cannot be personalised, re-ranked or run offline.

## 2. System shape

```
 Nightly GitHub Action
   TfNSW GTFS + OSM extract
        -> gtfs-compile  -> timetable.json (Greater Sydney only)
        -> (later) walking graph file
        -> published as static files

 App (iOS / web)
   downloads + caches static files
   engine: RAPTOR search, fares, walking prediction
   live delays <- Vercel function <- TfNSW GTFS-Realtime (cached ~15s)
   map <- static PMTiles file
```

## 3. Repository layout

```text
transit-planner/
├── package.json                 # npm workspaces
├── tsconfig.base.json
├── packages/
│   ├── engine/                  # timetable types, RAPTOR, walking, calendar (BUILT)
│   ├── fares/                   # Opal rules as data + interpreter (later)
│   └── walk-model/              # personalised walking prediction (later)
├── tools/
│   └── gtfs-compile/            # GTFS folders -> compact timetable (BUILT)
├── apps/
│   ├── mobile/                  # Expo app (first cut, M2)
│   ├── web/                     # React + Vite (M1)
│   └── proxy/                   # Vercel function: live feed cache (M3, built, not yet deployed)
└── packages/realtime/           # Live delay protocol and delay logic shared by proxy and apps (M3)
```

## 4. The engine

Pure TypeScript, no platform APIs, so it runs in Node, browsers and React Native.

- **Timetable format:** stops, routes, patterns (trips grouped by identical stop sequence), service calendars. [Fact] This is the layout RAPTOR expects.
- **Search:** RAPTOR rounds. Round k finds the earliest arrival using at most k vehicles. Each round that improves the arrival becomes one result, so results are a natural set of fastest vs fewest-transfer options.
- **Walking:** access to the first stop, transfers between nearby stops, and egress to the destination all go through a `WalkEstimator` interface. Today it is a baseline (straight line x circuity / speed). Later the personalised model plugs in without touching the search.
- **Time ranges:** every walk returns optimistic, expected and conservative seconds, so journeys can show a range, as the spec requires.
- **Provenance:** every journey and leg carries a status (`scheduled` for timetable data, `predicted` for walking).

### Known limits of the first version (all listed so none are silently dropped)

1. Previous-day runs that cross midnight are included since v26 (`docs/overnight-trips.md`). Next-day runs are not.
2. Patterns assume trips do not overtake each other.
3. Transfers use straight-line walking, no real footpaths or station interiors.
4. No real-time delays yet (Phase 2).
5. No fares, no accessibility filtering, no reliability scoring yet.

## 5. Data pipeline

- `gtfs-compile` reads unzipped GTFS folders (TfNSW publishes one per mode), crops to a Greater Sydney bounding box, drops non-boardable stops, groups trips into patterns and writes one JSON file by streaming.
- [Assumption] `stop_times.txt` is sorted by trip. The tool checks this and fails loudly if not.
- [Open] Full Sydney size and load time on an older iPhone. JSON is the first format. If it is too slow or large, move to a binary format with delta-encoded times.

## 6. Live data (Phase 2)

- One Vercel function fetches GTFS-Realtime (protobuf), caches it for about 15 seconds and returns a slim JSON delta (trip id, stop, delay).
- [Fact, TfNSW docs] The default key allows 60,000 calls a day and 5 per second. One feed polled every 15 s is about 5,760 calls a day, so six to eight feeds use most of the quota. This makes the shared cache required, and means phones must never poll TfNSW directly. Endpoint list: `docs/tfnsw-data-sources.md`.
- The engine applies delays on top of scheduled times and marks them `official_realtime`.
- **As built (M3, v23):** `apps/proxy` decodes the feeds and caches each for 15 s; apps ask for only the trips in their journeys (`/api/delays?modes=&trips=&date=`) and `packages/realtime` applies the delays and checks connections. The engine itself still plans on scheduled times; delays are layered onto the result, so a delayed vehicle is never rerouted around yet. Details and limits: `docs/live-delays.md`.
- Baking the key into the app also works for a private build. The Vercel function is better if it ever goes public, since a key inside an app can be extracted. [Fact] Keychain does not fix that for keys shipped in the app bundle.

## 7. Fares (Phase 3)

- Rules live as versioned, date-effective JSON data. A small interpreter runs on device.
- Golden test examples from official Opal documentation.
- Always labelled as an estimate when a rule cannot be confirmed.
- School Opal is a separate product with its own eligibility rules.

## 8. Walking and ML (Phase 6)

- Phase 1 to 5: deterministic model only.
- Phase 6: LightGBM quantile models trained offline, evaluated against the deterministic baseline, exported to ONNX, plus a pure TypeScript tree evaluator as a lighter fallback.
- Personal calibration stays on device. No raw GPS traces ever leave the phone by default.
- Training data needs an opt-in contribution path, which implies a small server later. Until then, the population model can be trained from public or self-collected data.

## 9. Community reports (Phase 5)

Needs shared storage. Plan: Vercel functions + a free-tier hosted database (Postgres or similar), report expiry, duplicate merge, confirm/contradict votes, and always shown separately from official alerts.

## 10. Milestones

- **M0 (now): engine proof.** Types, RAPTOR, tests on a synthetic network. Compile real TfNSW data. Measure load time and search time.
- **M1:** web planner (map + results list). Compare against the TfNSW Trip Planner API.
- **M2:** iOS app, dev build, same engine. Test on the oldest target iPhone.
- **M3:** live delays via Vercel function. Built in v23 (untested against real feeds, see `docs/live-delays.md`).
- **M4:** fares (built, v27 and v28; see `docs/opal-fares.md`).
- **M5a:** vehicle view and notes: live positions, occupancy, train car layout and facilities, per-vehicle notes (specified in `docs/vehicle-features.md`, v28; not built).
- **M5b:** trip sharing: send a journey link (and optionally live location) with ETA and delays, by Messages, web or app (specified in `docs/trip-sharing.md`, v33, link style and domain decisions v34; not built).
- **M5:** live navigation.
- **M6:** reports.
- **M7:** personalised walking.
- **M8:** multi-stop optimisation (chained time-dependent searches).

## 11. Risks

| Risk | Mitigation |
|---|---|
| Timetable too big or slow on old iPhones | Crop to Greater Sydney, benchmark first, move to binary format if needed |
| Straight-line walking is inaccurate | Add a walking graph file from OSM, then real transfers for big stations |
| TfNSW terms or rate limits | Central cache function, record limits in Phase 0 |
| Own RAPTOR has bugs | Tests, plus TfNSW Trip Planner API as comparison oracle |
| Shared key extraction | Vercel proxy before any public release |
| Scope growth | MVP is M0 to M2 only |

## 12. Open questions

1. Oldest iPhone and iOS version to support.
2. Which modes in the first release (suggest all TfNSW modes, since RAPTOR handles them uniformly).
3. Offline scope (suggest: whole Sydney timetable cached, live data when online).
4. Whether the app ever goes public (decides the key and moderation work).
