# Live delays (M3)

Added 7 December 2026 (v23). **Built and unit-tested, never run against real TfNSW feeds.** The real-feed checks are in `scripts/pending-tests.sh`.

## What it does

- Shows delays, cancellations and skipped stops on the legs of planned journeys, and a live arrival time for the whole journey.
- Checks every change between vehicles under live times and flags it as **tight** (under 60 s to spare) or **missed**.
- Refreshes every 30 s while a journey list is open. If live data is unavailable the apps keep showing timetable times and say so.

When a journey cannot be completed as planned (a vehicle is cancelled, skips a stop you need, or a change is missed) the apps offer **Find alternatives**, which plans the rest of the journey again around the live data (see "Re-planning" below). The first search still runs on scheduled times; re-planning happens on request, from the point of disruption.

## How it fits together

```text
phone / browser ──GET /api/delays?modes=rail,bus&trips=ID1,ID2&date=YYYYMMDD──▶ apps/proxy (Vercel function)
                                                                                   │  one fetch per feed per 15 s,
                                                                                   │  decoded and cached in memory
                                                                                   ▼
                                                              TfNSW GTFS-Realtime (protobuf, API key lives only here)
```

| Piece | Where | Notes |
|---|---|---|
| Shared protocol, delay logic, client | `packages/realtime` | Pure TypeScript. `applyLive(journey, response, date)` returns a copy of the journey with `live` fields. Scheduled fields never change. |
| Proxy | `apps/proxy` | `src/decode.ts` (protobuf), `src/handler.ts` (cache, backoff, validation), `src/function.ts` (Vercel entry). `npm run build-proxy` bundles everything into `apps/proxy/api/delays.js`. |
| Types on journeys | `packages/engine/src/types.ts` | `TransitLeg.live`, `Journey.live`, `ConnectionCheck`. |
| Feed check | `apps/proxy/scripts/check-live.ts` | `npm run check-live -- data/timetable.bin`. Regional feeds (`nswtrains`, `regionbuses`) are not judged because the timetable is cropped to Greater Sydney; other feeds warn under 80% and fail under 50% (v35). |

### Request and response

- Request: `modes` (rail, metro, tram, bus, ferry), `trips` (up to 24 realtime trip ids), `date` (YYYYMMDD). Nothing else is sent: no coordinates, no stop names, no device id.
- Response: `{ v: 1, fetchedAtMs, feeds: [{ id, ok, stale?, feedTimeMs?, error? }], trips: { <tripId>: { start?, cancelled?, delay?, stops: [[stopId, arrivalDelaySec|null, departureDelaySec|null, flag]] } } }`. `flag` is 0 normal, 1 skipped, 2 no data.
- Status codes: 200 (at least one feed worked), 400 (bad input), 405, 502 (no feed could be fetched, never cached), 503 (key not set).

## Re-planning (v24)

Added 7 December 2026. Unit-tested only; never run against real feeds. Web UI only (the iPhone app is sidelined, see `docs/instructions-log.md`).

**Engine.** `JourneyQuery.live` takes a `LiveOverlay` (the proxy's `trips` object as is, keyed by realtime trip id). For each trip named in it the engine builds a "shadow" copy of the pattern with the live times:

- a **cancelled** run is switched off for that search;
- a **delayed** run leaves and arrives at its live times (GTFS-realtime carry-forward, see `perPositionDelays` in `packages/engine/src/live.ts`);
- a **skipped** stop can be neither boarded nor alighted at;
- **early** running is not used to board earlier: a departure is never moved before its timetable time, only arrivals can be early;
- an update whose `start` date differs from the query's date is ignored.

In a shadow pattern delays can put runs out of order, so boarding scans all runs and takes the earliest live departure instead of using the timetable's binary search. Patterns without live data take the old fast path, so a search with live data costs about the same (synthetic network, sandbox: median 12 ms with, 15 ms without; the first live search builds a trip-id index, about 0.2 s once). The index adds roughly 20 MB of heap on the synthetic 220,000-trip network.

Result legs keep **timetable** times, as before. Pass the journeys through `applyLive` with the same response to attach the live times; the clock, connection checks and disruption are then consistent with what the search assumed.

**Disruption.** `applyLive` now sets `journey.live.disruption` for the first leg that cannot be used: `cancelled`, `skipped` (boarding or alighting stop skipped) or `missed` (live slack below zero). It records where the traveller would be before that leg (`from`) and when (`readyAtSec`): the end of the previous vehicle leg at its live arrival, or the journey origin when it is the first vehicle.

**Helper.** `replanDisrupted` (`packages/realtime/src/replan.ts`) plans from that place and time to the original destination with the overlay set, asks the feed about the alternatives (they use trips nobody has asked about yet), and plans again if that changed the answer (default 2 passes, then a final live fetch so the shown alternatives carry live times). If the fetch fails the alternatives are shown on timetable times. The list is sorted by live arrival.

**Web.** A disrupted journey shows the reason and a **Find alternatives** button. Alternatives are not refreshed automatically, and a note says when their live data was fetched. `?simulateCancel` on the page URL pretends the selected journey's first vehicle is cancelled, so the feature can be tried with no key or proxy.

**Limits.**

- Alternatives start from the point of disruption, not from where you are now: no GPS yet (that is M5). If you are already past that point, search again.
- The first pass only knows about the trips already asked about (at most 24 per request). Later passes learn about the alternatives only; a trip nobody asked about is planned on the timetable.
- A cancellation that is not yet in the feed cannot be planned around.
- Overtaking among live-adjusted runs is handled at boarding only. A rider already on a run keeps it to the end of the search round.
- A journey where several things go wrong is re-planned from the first one.

## Rules that matter

1. **Trip ids must match.** The compiler prefixes every id with its feed folder (`sydneytrains:1234`). The apps strip that prefix before asking. This only finds anything if the timetable was compiled from the per-mode "For Realtime" bundles (`bash scripts/fetch-gtfs.sh modes`), not the Complete bundle. `npm run check-live` reports the match rate per feed; under 80 percent exits with an error.
2. **Delay semantics** follow GTFS-realtime: a delay at a stop carries to later stops until the next update. For the boarding stop the delay comes from the last update before the first listed stop of the leg, then the trip-level delay, then (flagged `estimated`) the first delay known on the leg.
3. **A change is `tight` under 60 s of live slack**, `missed` below 0 or when the next vehicle is cancelled. Slack = live boarding time minus (live arrival plus the planned walk between).
4. **A realtime run with a different `start_date`** from the journey's date is ignored.

## Quota and key safety

- TfNSW default plan: 60,000 calls a day, 5 a second, shared across all endpoints on the key.
- The proxy fetches a feed at most once per 15 s per running instance, coalesces simultaneous requests, starts upstream fetches at least 250 ms apart (TfNSW allows 5 a second), backs off 5 s after a failure, and serves a stale copy (marked) for up to 2 minutes when a refresh fails. A request for rail touches 2 feeds, so with all five modes in use the worst case is about 8 feeds × 5,760 = 46,000 calls a day from one instance, under the quota. Feeds nobody asks about are never fetched.
- **Caveat:** the cache is per function instance. Vercel can run several instances under load, each fetching on its own. For a private app this is fine; before any public release add a shared cache (for example Vercel KV or Blob) or limit concurrency.
- The key is read from `TFNSW_API_KEY` on the server, sent only to `api.transport.nsw.gov.au` as `Authorization: apikey …`, never put in a URL or a response, and never in the app.
- Anyone who knows the proxy URL can use it. CORS (`ALLOWED_ORIGIN`) only restricts browsers. A phone app cannot keep a shared secret. For a private app, keep the URL private and watch usage in the Vercel dashboard.

## Privacy

The proxy sees trip ids and modes: which services you looked at, and when, from your IP address. Vercel keeps request logs. It never sees where you are or where you are going. This is one step weaker than the offline-only planner, which is why live data is optional (leave `VITE_LIVE_URL` and `EXPO_PUBLIC_LIVE_URL` unset for scheduled-only).

## Vercel plan

The owner is on the **free Hobby plan**. Per Vercel's Hobby plan page (checked 7 December 2026, not yet confirmed by a deploy): Vercel Functions are included, with 1,000,000 invocations a month and a 300 s maximum duration. Hobby is for personal, non-commercial use only, which fits a private app. Going public or commercial would need Pro. Over the limits, the feature pauses for about 30 days rather than billing. Runtime logs on Hobby cover 1 hour.

Rough usage: one invocation per phone per 30 s refresh while a journey list is open, so a single user stays far under 1,000,000 a month. The 15 s feed cache keeps TfNSW calls low regardless.

## Deploying (not yet done)

1. Vercel project from this repo, **Root Directory** `apps/proxy`, turn on "Include source files outside of the Root Directory" (the build needs `packages/`). `vercel.json` already sets the build command (`npm run build`) and output directory (`public`).
2. Environment variables: `TFNSW_API_KEY` (required), `ALLOWED_ORIGIN` (your web app's origin, optional).
3. Check: `curl "https://<project>.vercel.app/api/delays?modes=metro&trips=probe"` should return JSON with a `feeds` list, and `curl "https://<project>.vercel.app/api/alerts"` should return JSON with `"v":1` and an `alerts` list (see `docs/service-alerts.md`). Both functions come from the same build and the same `TFNSW_API_KEY`.
4. Point the apps at it: `VITE_LIVE_URL=https://<project>.vercel.app/api/delays npm run web`, and `EXPO_PUBLIC_LIVE_URL=… npm run mobile`.

The Vercel setup steps are from Vercel's documentation and have not been run. The function format (`export default { fetch }` in a bundled `api/delays.js`) matches their Node.js runtime docs and the bundle was exercised under plain Node, but not on Vercel.

## Running it locally without a key

```bash
FIXTURE_FILE=apps/proxy/test/fixtures/sample-trip-updates.pb npm run proxy
curl "http://127.0.0.1:8787/api/delays?modes=metro&trips=T1,T2"
```

With a key: `TFNSW_API_KEY=… npm run proxy`.

**Without a second terminal (v42):** `TFNSW_API_KEY=… npm run web` serves the same `/api/delays`, `/api/alerts` and `/api/vehicles` from inside the web dev server (`apps/web/vite.config.ts`, plugin `live-proxy`, handlers from `apps/proxy/src/middleware.ts`) and points the pages at them. The key is read in the server process and never sent to the page. See the README section "Live data in the dev server".

## Known limits

- Re-planning is on request, from the point of disruption, web only (see "Re-planning").
- Updates that carry only an absolute time are ignored.
- Trips added by the operator that are not in the static timetable (ADDED, replacement services) cannot be shown, because the engine does not know them.
- Delays at the boarding stop are sometimes estimated (flagged "estimated" in the note) when the feed omits stops the vehicle has already passed.
- Parramatta and Newcastle light rail, Manly Fast Ferry and regional feeds beyond NSW TrainLink and regional buses are not in the feed list (paths unverified).
- Per-instance cache (see above). Service alerts are separate (`docs/service-alerts.md`). No vehicle positions or occupancy.
- Early running (negative delay) is shown as early; the apps do not hold the vehicle to its timetable departure.

## On the iPhone (v71)

The SwiftUI app does not use the proxy. With the owner's own key (Settings, kept in the Keychain) it downloads the realtime protobuf feeds directly from `api.transport.nsw.gov.au`, hands the bytes to the engine (`loadLiveFeed`), and the same `packages/realtime` code works out delays (`liveSummaries`). The decoder is `packages/realtime/src/decode.ts`, a dependency-free reader for the trip-update fields, checked in `apps/proxy/test/decode-lite.test.ts` against the proxy's protobufjs decoder on the same fixture. Not yet run against the real feeds from a phone: see "SwiftUI live delays" in `scripts/pending-tests.sh`. Re-planning is not on the iPhone yet.

**Service alerts on the iPhone (v72).** The phone also downloads the alerts feed (`ALERTS_FEED` in `packages/realtime/src/feeds.ts`, the same path the proxy uses), at most every 5 minutes, and hands it to `loadAlertsFeed`. `decodeAlertsLite` (`packages/realtime/src/decode-alerts.ts`) gives the same alerts as the proxy's decoder on the same fixture (`apps/proxy/test/decode-alerts-lite.test.ts`). Matching to journeys is the web app's `alertsForJourney`, run inside the engine. Unlike the proxy, the phone does not cut the list to the next 48 hours or to 300 alerts; matching already ignores alerts that are not active while a leg runs. Not yet run against the real feed: see "SwiftUI service alerts" in `scripts/pending-tests.sh`.

