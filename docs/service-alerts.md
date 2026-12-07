# Service alerts (M3, last piece)

Added 7 December 2026 (v25). **Built and unit-tested; never run against the real TfNSW alerts feed.** The real-feed checks are in `scripts/pending-tests.sh`.

## What it does

- Shows the service alerts (trackwork, detours, lifts out, reduced service, and so on) that touch each planned journey: a short note on the journey card ("2 service alerts", amber, or red when an alert says no service), and the full list under the selected journey, each with its effect, headline, which leg it applies to, a **Details** drop-down and a **More information** link.
- Web only, like re-planning. The iPhone app is sidelined (see `docs/instructions-log.md`) and is unchanged.
- Alerts are information. They do **not** change the journey search and do **not** trigger **Find alternatives**; only live trip data (cancelled, skipped, missed) does that.

## How it fits together

```text
browser ──GET /api/alerts (no parameters)──▶ apps/proxy (Vercel function, api/alerts.js)
   │                                             │  one fetch a minute, decoded and cached in memory
   │◀──── every alert active now or within 48 h ─┘            ▼
   │                                       TfNSW /v2/gtfs/alerts/all (GTFS-realtime Alert, API key only on the proxy)
   ▼
alertsForJourney(journey, alerts, date)   works out, on the device, which alerts touch which leg
```

| Piece | Where | Notes |
|---|---|---|
| Wire types | `packages/realtime/src/types.ts` | `LiveAlert`, `AlertEntity`, `AlertsResponse`. |
| Matching and wording | `packages/realtime/src/alerts.ts` | `alertsForJourney`, `alertsForAll`, `journeyAlertNote`, `effectLabel`, `safeAlertUrl`, `sydneyDayStartSec`. |
| Client | `packages/realtime/src/client.ts` | `fetchAlerts`, `alertsUrlFromLiveUrl`. |
| Decoder | `apps/proxy/src/decode-alerts.ts` | Inline protobuf schema, field numbers checked against a fixture written with Google's official bindings (`test/fixtures/make-alerts-fixture.py`). |
| Handler | `apps/proxy/src/alerts.ts` | Cache, backoff, stale serving, 48-hour window, ordering, cap. |
| Entry points | `apps/proxy/src/alerts-function.ts` (Vercel), `dev-server.ts` (local, serves `/api/alerts` too) | `npm run build-proxy` writes `api/delays.js` and `api/alerts.js`. |
| Feed check | `apps/proxy/scripts/check-alerts.ts` | `npm run check-alerts -- data/timetable.bin` (needs key). |

## Privacy: the request carries nothing

Unlike delays (which name trip ids), `GET /api/alerts` has **no parameters**. The proxy returns the same list to everyone and the app does the matching. The proxy therefore cannot learn which journeys you looked at, and the response is the same for every caller, so Vercel's CDN can cache it (`s-maxage=30`). The cost is a larger response (at most 300 alerts, each header capped at 200 characters and description at 800), which is why alerts are fetched every 5 minutes, not every 30 seconds.

## Matching rules

Only transit legs are matched. Walking legs never are; a problem at a station reaches you through the vehicle legs that board or alight there.

An alert's **selectors** say what it is about. Every field present in one selector must match (route R2 *and* stop S9 means "R2 at S9"); an alert applies if any one of its selectors matches a leg.

| Selector names | Matches a leg when | Shown as |
|---|---|---|
| a trip (with a date, if given) | the leg's realtime trip id equals it and the date equals the journey's date | most specific |
| a route | the leg's route id equals it (feed prefix removed) | |
| a stop | the id equals the leg's boarding or alighting stop **or the station that stop belongs to** (v34; the feed mostly names stations, for example 200060, not platforms). A stop the vehicle only passes counts only for **no service** and **detour** effects. | |
| only a route type | the type maps to the leg's mode (basic codes and the 100/200/400/700/900/1000/1200 series) | least specific |
| only an agency, or nothing | never (the timetable has no agencies); the proxy drops these | |

An alert must also be **active while the leg runs**: any of its periods overlaps the leg's time, using live times when the leg has them. No periods means always active. Day boundaries use Sydney local midnight.

Order: by severity first (**no service** is red; reduced service, significant delays, detour, changed service, stop moved and accessibility are amber; everything else is plain), then most specific selector (trip, route, stop, mode), then the feed's own order. Each alert appears once, with the legs it touches. The proxy applies the same severity order before it cuts the list to 300.

## Safety of the text

Alert text comes from a third party. The proxy removes control characters, cuts long text, and keeps a link only if it is `http` or `https`; the app checks again (`safeAlertUrl`) and renders text as plain text through React, never as HTML. Links open in a new tab with `rel="noopener noreferrer"`.

## Quota

One extra upstream call a minute per running proxy instance, about 1,440 a day, on top of the delay feeds (see `docs/live-delays.md`, "Quota and key safety"). As with delays, the cache is per function instance.

## Trying it

- **No key, no proxy:** open the web app with `?simulateAlert`. Two made-up alerts (a detour on the selected journey's first route, a lift out at its last stop) are added to the selected journey.
- **Offline proxy:** `FIXTURE_FILE=apps/proxy/test/fixtures/sample-trip-updates.pb ALERTS_FIXTURE_FILE=apps/proxy/test/fixtures/sample-alerts.pb npm run proxy`, then `curl http://127.0.0.1:8787/api/alerts`. (The fixture's alerts are dated December 2026, so the ones with end dates in the past disappear once the clock moves on.)
- **Real feed:** `TFNSW_API_KEY=… npm run check-alerts -- data/timetable.bin`.
- Configuration: the web app finds the alerts address by replacing `/delays` with `/alerts` in `VITE_LIVE_URL`. Set `VITE_ALERTS_URL` to override it. With neither, no alerts are requested.

## Not verified (the real-feed questions)

1. That `GET /v2/gtfs/alerts/all` returns **protobuf** with `Accept: application/x-google-protobuf`, like the trip-update feeds. The path is on an official TfNSW page (`docs/tfnsw-data-sources.md` section 5) but has not been called. If it answers JSON, `check-alerts` fails with a decode error and the decoder needs a JSON branch.
2. That the **route, stop and trip ids** in alerts are the ones in the per-mode static bundles (the same condition as for delays). `check-alerts` prints the match rate and the ids it could not find. Alerts that name ids the timetable lacks are simply never shown.
3. How TfNSW fills the fields in practice: whether most alerts name routes, stops or only agencies; whether descriptions contain HTML; whether `active_period` is reliable. `check-alerts` prints the selector mix so this can be seen before the UI is judged.
4. The per-mode alert endpoints (`/buses`, `/sydneytrains`, …) are not used; `/all` is one call. If `/all` turns out to omit a mode, add the per-mode paths in `apps/proxy/src/alerts.ts`.

## Parent stations (v34)

The first real run (7 December 2026) found that only 1 of 105 stop ids in the alerts feed was in the timetable. The feed names stations by their GTFS parent id, while the timetable keeps only boardable platforms and stands. Since v34 the compiler keeps `parent_station` (`TimetableStop.parent`, prefixed like ids), the binary file stores it only for stops that have one (older files still load, and older readers ignore it), journey legs carry it as `Place.parentStopId`, and the matcher accepts either id. **A timetable compiled before v34 has no parents: recompile it** (`SKIP_DOWNLOAD=1 bash scripts/pending-tests.sh --no-phone` reuses the downloaded feeds). `check-alerts` prints how many stops have a parent.

Still true after the change: trip ids in alerts are mostly for other dates, so they rarely match today's runs, and route ids that belong to regional services outside the timetable never match.

## Known limits

- Alerts for a date more than 48 hours ahead are not shown (the proxy does not send them). The page says "next 48 hours".
- Alerts are shown for the journey list only, not for the alternatives that **Find alternatives** produces.
- A stop alert is not matched against the walk to or from a stop, or against a change between two stops that are far apart. Only boarding and alighting stops count.
- An alert that names only an agency (for example "all Sydney Trains services") is dropped; so is one that names nothing the timetable has.
- On the two daylight-saving change days, times after the clock change can be an hour out, because "seconds since midnight" is measured from local midnight here and from noon minus 12 hours in GTFS.
- Service alerts are not used to change the journey search (no avoiding a closed station); that would be a later step.
