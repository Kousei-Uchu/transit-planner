# TfNSW Data Sources

Researched 3 December 2026 from the TfNSW Open Data Hub, its forum, and community sources. Nothing here has been called with a live key yet, because there was no key and no network access to TfNSW during the research.

Status labels:

- **Confirmed (portal)**: listed on an official TfNSW or Data.NSW page.
- **Confirmed (secondary)**: seen in a community project or forum post, not on an official listing page.
- **Unverified**: inferred or incomplete. Check with the OpenAPI console in the portal before relying on it.

## 1. Access basics (Confirmed, portal)

- Register on the Open Data Hub, create an application, and add the datasets you need under API Management. A key only works for datasets added to its application.
- Gateway: `https://api.transport.nsw.gov.au`
- Auth header on every request: `Authorization: apikey <YOUR_KEY>`
- Default Bronze plan: **60,000 calls per day, 5 per second**, shared across all endpoints on the key.
- TfNSW's own guidance: call static GTFS about once a day per mode, and realtime feeds no more than once every 10 to 15 seconds.
- Realtime responses are protobuf (binary), not JSON. Decode with the standard `gtfs-realtime.proto` plus TfNSW's extension proto (section 6).
- Data licence: Creative Commons Attribution. Attribution is required in the app.
- Files hosted on the portal itself (zips, yaml, proto files) show "Login to download", so direct browser-style links need a logged-in session. Use the API endpoints with the key instead.

## 2. Static timetables

### 2a. Complete GTFS (all operators)

| Item | Value | Status |
|---|---|---|
| API | `GET https://api.transport.nsw.gov.au/v1/publictransport/timetables/complete/gtfs` | Confirmed (portal) |
| Portal zip | `https://opendata.transport.nsw.gov.au/data/dataset/d1f68d4f-b778-44df-9823-cf2fa922e47f/resource/67974f14-01bf-47b7-bfa5-c7f2f8a950ca/download/full_greater_sydney_gtfs_static_0.zip` (270.2 MiB) | Confirmed (portal), login likely needed |
| Contents | agency, calendar, calendar_dates, routes, shapes, stop_times, stops, trips | Confirmed (portal) |
| Coverage | All operators, including regional, trackwork and routes not in realtime feeds. School bus routes not included at last documentation | Confirmed (portal) |
| Update frequency | Daily | Confirmed (portal) |
| Response is a zip | Expected, not yet checked | Unverified |

### 2b. "For Realtime" bundles (per mode, match the realtime feeds)

Base: `https://api.transport.nsw.gov.au/v1/gtfs/schedule/`

| Path | Mode | Status |
|---|---|---|
| `sydneytrains` | Sydney Trains | Confirmed (portal) |
| `buses` | Sydney buses, all operators | Confirmed (portal) |
| `ferries/` | Ferries (old combined path) | Confirmed (portal) |
| `ferries/sydneyferries` | Sydney Ferries | Confirmed (secondary) |
| `lightrail/` | Light rail (old combined path) | Confirmed (portal) |
| `lightrail/cbdandsoutheast` | CBD and South East Light Rail | Confirmed (secondary) |
| `nswtrains` | NSW TrainLink regional trains and coaches | Confirmed (portal) |
| `regionbuses/` | Regional buses (Transport Connected Bus) | Confirmed (portal) |
| `metro` | Sydney Metro v1, **superseded** | Confirmed (portal) |

Sydney Metro v2: `https://api.transport.nsw.gov.au/v2/gtfs/schedule/metro` (Confirmed, secondary, forum announcement).

Not yet found: exact static paths for Inner West, Parramatta and Newcastle light rail, and Manly Fast Ferry. The API status page lists Parramatta and Newcastle light rail and Manly Fast Ferry as separate feeds. Check the OpenAPI console (Unverified).

## 3. Realtime trip updates (delays, cancellations)

| Path | Status |
|---|---|
| v2: `https://api.transport.nsw.gov.au/v2/gtfs/realtime/sydneytrains` | Confirmed (secondary) |
| v2: `https://api.transport.nsw.gov.au/v2/gtfs/realtime/metro` | Confirmed (secondary) |
| v2: `https://api.transport.nsw.gov.au/v2/gtfs/realtime/lightrail/innerwest` | Confirmed (secondary) |
| v1: `https://api.transport.nsw.gov.au/v1/gtfs/realtime/buses` | Confirmed (portal and secondary) |
| v1: `https://api.transport.nsw.gov.au/v1/gtfs/realtime/nswtrains` | Confirmed (portal and secondary) |
| v1: `https://api.transport.nsw.gov.au/v1/gtfs/realtime/regionbuses/` | Confirmed (portal) |
| v1: `https://api.transport.nsw.gov.au/v1/gtfs/realtime/ferries/sydneyferries` | Confirmed (secondary) |
| v1: `https://api.transport.nsw.gov.au/v1/gtfs/realtime/lightrail/cbdandsoutheast` | Confirmed (secondary, TfNSW forum announcement "CBD and South East Light Rail Real-time data now available"; the page lists no v2 path) |
| v1 `sydneytrains` | **Deprecated 27 May 2025**, use v2 (Confirmed, forum) |
| v1 `metro` | **Superseded** by v2 (Confirmed, portal) |
| Parramatta, Newcastle light rail, Manly Fast Ferry | Unverified |

## 4. Realtime vehicle positions

| Path | Status |
|---|---|
| v2: `https://api.transport.nsw.gov.au/v2/gtfs/vehiclepos/sydneytrains` | Confirmed (portal) |
| v2: `https://api.transport.nsw.gov.au/v2/gtfs/vehiclepos/metro` | Confirmed (portal) |
| v2: `https://api.transport.nsw.gov.au/v2/gtfs/vehiclepos/lightrail/innerwest` | Confirmed (portal) |
| v1: `https://api.transport.nsw.gov.au/v1/gtfs/vehiclepos/buses` | Confirmed (secondary) |
| v1: `https://api.transport.nsw.gov.au/v1/gtfs/vehiclepos/nswtrains` | Confirmed (secondary) |
| v1: `https://api.transport.nsw.gov.au/v1/gtfs/vehiclepos/ferries/sydneyferries` | Confirmed (secondary) |
| v1: `https://api.transport.nsw.gov.au/v1/gtfs/vehiclepos/lightrail/cbdandsoutheast` | Confirmed (secondary, same forum post) |
| v1 `sydneytrains` | **Deprecated 27 May 2025** (Confirmed, forum) |
| Other regional, Parramatta and Newcastle light rail, Manly Fast Ferry | Unverified paths |

Note from the forum: Sydney Trains positions come from signal locations and only update when a train has moved.

## 5. Service alerts (v2, Confirmed, portal)

Base: `https://api.transport.nsw.gov.au/v2/gtfs/alerts`

Operations: `/all`, `/buses`, `/ferries`, `/lightrail`, `/nswtrains`, `/sydneytrains`, `/metro`, `/regionbuses`

`/all` is the cheapest way to get every alert in one call.

## 6. Protobuf definitions

- Standard GTFS-realtime: `https://github.com/google/transit/blob/master/gtfs-realtime/proto/gtfs-realtime.proto` (Confirmed, portal)
- TfNSW extension 1007 (vehicle descriptor, carriage occupancy): download from the portal, login needed. Remove the trailing `.txt` after downloading. (Confirmed, portal)
- Newcastle Light Rail has its own carriage proto (Confirmed, portal).

## 7. Trip Planner API (Confirmed, portal)

Base: `https://api.transport.nsw.gov.au/v1/tp/`

| Endpoint | Purpose |
|---|---|
| `GET /trip` | Journey options, with walking legs and real-time. Use `outputFormat=rapidJSON` |
| `GET /stop_finder` | Stop, station, POI and address search |
| `GET /departure_mon` | Departures from a stop, with real-time |
| `GET /add_info` | Service alerts |
| `GET /coord` | Stops and POIs near a coordinate. Note: longitude comes first in `coord` parameters |

- The **Opal fare component of `/trip` was withdrawn on 16 October 2023.** So this API cannot supply fares. It is still useful as a test oracle for routing.
- A community middleware re-injects fares into `/trip` responses: `github.com/jxeeno/tfnsw-opal-fare-calculator`. It is unsupported by TfNSW and worth studying for the fare engine (it builds distance matrices, fare tables and public holiday data). Treat it as a reference, not a dependency.
- Manual: `https://opendata.transport.nsw.gov.au/sites/default/files/2026-04/trip-planner-api-manual-opendataproduction-v3.3.pdf`

## 8. Other useful documents (Confirmed, portal)

- GTFS and GTFS-R implementation specification (June 2025): `https://opendata.transport.nsw.gov.au/sites/default/files/2025-09/TfNSW%20GTFS%20%20GTFS%20R%20Implementation%20Specification%20v2%20June%202025.pdf`
- Reference tables (overlapping agencies in feeds, NSW Trains services): `https://opendata.transport.nsw.gov.au/data/dataset/reference-tables-tfnsw-gtfs-feeds`
- Sydney Trains realtime technical document v3.7: `https://opendata.transport.nsw.gov.au/sites/default/files/2026-04/Real%20Time%20Train%20Technical%20Document%20v3_7_Open_Data.pdf`
- Bus technical document v4.4: `https://opendata.transport.nsw.gov.au/sites/default/files/2024-10/TfNSW_Realtime_Bus_Technical_Doc_v4.4.pdf`
- Terms: `https://opendata.transport.nsw.gov.au/sites/default/files/2024-09/TfNSW-Open-Data-Portal-Terms.pdf`
- Data licence: `https://opendata.transport.nsw.gov.au/datalicence`
- API status: `https://opendata.transport.nsw.gov.au/tfnsw-apistatus`
- Data update status: `https://opendata.transport.nsw.gov.au/dataset-status`

## 9. What this means for the design

1. **The 60,000 per day quota forces a shared cache.** One realtime feed polled every 15 seconds is 5,760 calls a day. Six to eight feeds uses most of the quota. Phones must never poll TfNSW directly. The planned Vercel function (one fetch per feed per interval, cached, shared by all users) is required, not optional.
2. **Complete GTFS and the realtime bundles are different datasets.** The Complete bundle is exported from TfNSW's DIVA system and includes trackwork and regional routes. The realtime bundles come from each operator, and their trip IDs match the realtime feeds. A forum reply also says the realtime bundles have somewhat lower data quality and slightly different shapes. [Recommendation] Use the Complete bundle for M0 (one download, widest coverage) to measure size and speed, then switch Sydney modes to the realtime bundles at M3 so delays can be matched to trips. Our compiler already accepts several feed folders, so this is a configuration change. [Open] Whether trackwork replacement services appear in the realtime bundles.
3. **Sydney Trains mixes versions.** Static timetables are v1 (`v1/gtfs/schedule/sydneytrains`) while realtime is v2. Metro static and realtime are both v2.
4. **After-midnight times are real.** Bus feeds use times past 24:00 (for example 25:14:00). The engine handles these for the current service day, but trips from the previous day that are still running are not yet included. This matters for late-night bus routes and is now a higher priority fix.
5. **Service IDs are only unique within a feed.** The compiler already keeps them per feed and prefixes ids, so this is handled.
6. **Fares cannot come from TfNSW's API.** The fare engine must be built from published fare rules and distance data (see section 7).
7. **Attribution is required** (Creative Commons Attribution licence).

## 10. How the app uses the realtime feeds (added 7 December 2026, M3)

- The feed list the proxy polls is `packages/realtime/src/feeds.ts`. It holds the trip-update paths from section 3, each tagged `portal` or `secondary` evidence. None has been called with a live key yet. `npm run check-live` (needs a key) is the first call and reports, per feed, how many realtime trip ids and stop ids match the compiled timetable.
- Trip updates (delays) and service alerts (section 5, `/v2/gtfs/alerts/all`, see `docs/service-alerts.md`) are used. Vehicle positions (section 4) are not used yet; the planned use, including the 1007 carriage fields, is in `docs/vehicle-features.md`. Neither the delay feeds nor the alerts feed has been called with a real key.
- Where a stop update gives only an absolute time and no delay, it is ignored (the proxy counts these as `timeOnlyUpdates`), because the proxy does not hold the schedule.
- The Complete bundle's trip ids do not match the realtime feeds. Live delays need the per-mode bundles (`bash scripts/fetch-gtfs.sh modes`).

## 11. Fleet and facilities pages (for the vehicle reference, `docs/vehicle-features.md`)

- `https://transportnsw.info/travel-info/ways-to-get-around/train/fleet-facilities` (Confirmed, read 7 December 2026): an index page linking to
  Sydney and Intercity train fleet, NSW TrainLink Regional train fleet and Regional coach fleet. Subpages for Waratah, Millennium, Tangara and K-set read on 7 December 2026 (Confirmed; the fetch returned a stored copy dated 6 December).
- The owner also names fan wikis as acceptable sources; they are secondary and are cited as such.
- Each of those pages gives, per car type: seating capacity, builder, years introduced, number built, weight, length, width and height,
  and one feature list for the class (accessibility, information, air conditioning). **None gives car order, toilets, quiet
  carriages or luggage space.** Page last-modified dates: Waratah 25 Sep 2020, Millennium 14 Jul 2020, Tangara and K-set 11 Sep 2020.
- Read 7 December 2026 (v30, Confirmed; stored copies): Oscar, Hunter, V-set, Endeavour (all last modified 11 Sep 2020) and Mariyung (29 Nov 2024,
  under `.../sydney-intercity-train-fleet/mariyung-trains`). Same layout as above, except **Mariyung gives per car type: ambulant toilet,
  accessible toilet, seated capacity, quiet carriage, bike rack and luggage rack figures**, and Oscar, Hunter and Endeavour name a car type
  \"with toilet\" or \"with luggage area\". V-set seating and weight are ranges. The fleet pages are not kept current for retirements (V-sets).
- Sydney Metro: `https://www.sydneymetro.info/metro-trains` (Confirmed, read 7 December 2026): class-level features only (three double doors per side
  per car, two multi-purpose areas per train, wheelchair spaces); no per-car data, seats, dimensions or car order.
- Not yet read: NSW TrainLink Regional train fleet (XPT, Xplorer) and the regional coach fleet; the C set and S set pages (not on the index).
- Not TfNSW: `github.com/SamLeatherdale/sydneytrainscarlookup` (Secondary): car number blocks per class and car type, no licence file.
- Trip id set type letters, from a search excerpt of the Real Time Train Technical Document v3.4 (open data portal): A Waratah,
  B Waratah Series 2, C C Set, D Mariyung (New Intercity Fleet), H Oscar, J Hunter (v3.4 and v3.5 excerpts agree). The excerpts were cut off; the full table is unread.
  Whether the live feed uses these letters in `trip_id` is checked by `check-vehicles`.

## 12. Vehicle position feeds as observed (7 December 2026, `check-vehicles`, Secondary until the proto is read)
See `docs/vehicle-features.md` section 10. In short: VehiclePosition 1007 (consist) is filled for Sydney Trains, Metro and Inner West light rail; VehicleDescriptor
1007 is filled for every mode (field 3 is the model string); Position 1007 (track direction) was never present. All seven feeds answered; the
vehiclepos paths in section 4 worked as listed.

