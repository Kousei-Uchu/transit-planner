# Transit Planner

Sydney multimodal journey planner. The routing engine runs on the device, so there is no hosted backend to pay for or maintain. See `docs/architecture-plan.md` for the full design.

## Setup

Requires Node 20 or newer.

```bash
npm install
npm test            # engine and compiler tests
npm run typecheck   # TypeScript checks for every package
npm run build-bridge # one-file engine script for the SwiftUI app (docs/ios-native-swiftui.md 5.1)
npm run golden      # rewrite the bridge's golden cases after a deliberate engine change (5.2)
# SwiftUI app: see apps/ios/README.md (needs a Mac)
npm run bench       # speed test on a synthetic Sydney-sized network
npm run bench-real  # after compiling real data: times data/timetable.json and prints sample journeys
npm run pending-tests   # every check not yet run by a human, in one command (use --quick for the no-key subset)
npm run web           # the web app and data browser; with TFNSW_API_KEY set it also runs the live proxy itself (see below)
npm run proxy         # live proxy on its own on localhost, serving /api/delays, /api/alerts and /api/vehicles (TFNSW_API_KEY=..., or FIXTURE_FILE=apps/proxy/test/fixtures/sample-trip-updates.pb and ALERTS_FIXTURE_FILE=apps/proxy/test/fixtures/sample-alerts.pb)
npm run check-live    # needs key: do live feed ids match the compiled timetable?
npm run check-alerts  # needs key: does the alerts feed decode, and do its route and stop ids match the timetable? (docs/service-alerts.md)
npm run compare-tp    # needs TFNSW_API_KEY: compares random journeys with the TfNSW Trip Planner (--sweep 60,120,180 tries transfer times; --by-stop-id is experimental and gave worse results)
```

## Live data in the dev server (no second terminal)

`npm run web` runs the proxy inside the Vite dev server. Put the key where only the server reads it, either in the shell or in a git-ignored file:

```bash
TFNSW_API_KEY=[REDACTED] npm run web
# or: echo 'TFNSW_API_KEY=[REDACTED]' > apps/web/.env.local   (the project root works too), then npm run web
```

The server prints `live proxy: on at /api/delays, /api/alerts and /api/vehicles`, and the planner and the data browser (`/data.html`, including its Vehicles page) use it with no other setting. The key stays in the server process; only `VITE_` variables ever reach the page. For offline testing set `VEHICLES_FIXTURE_FILE` / `ALERTS_FIXTURE_FILE` / `FIXTURE_FILE` (files in `apps/proxy/test/fixtures`) instead of a key. If `VITE_LIVE_URL` is set (a deployed proxy) it is used and the built-in one stays off; `DEV_PROXY=0` switches it off. Production still uses the Vercel functions.

## Compiling real TfNSW data

1. Register on the Transport for NSW Open Data Hub, create an application, and add the datasets you need under API Management (a key only works for datasets added to its application). Full endpoint list: `docs/tfnsw-data-sources.md`.
2. Download the feeds. The script reads your key from the environment and never prints it:

```bash
export TFNSW_API_KEY="your key"
bash scripts/fetch-gtfs.sh            # Complete bundle (default, one download, widest coverage)
bash scripts/fetch-gtfs.sh modes      # per-mode bundles that match the realtime feeds
```

3. Compile into one timetable file:

```bash
npm run compile-gtfs -- --out data/timetable.json data/gtfs/complete
# or, for the per-mode bundles:
npm run compile-gtfs -- --out data/timetable.json data/gtfs/*
```

TfNSW limits the default plan to 60,000 calls a day and 5 per second. Static feeds change daily, so download at most once a day.

Optional: `--bbox minLat,minLon,maxLat,maxLon` to change the crop area (defaults to Greater Sydney).

The compiler needs `stop_times.txt` sorted by trip. It stops with a clear error if it is not.

### Or download last night's timetable instead (v45)

Once the "Nightly timetable" workflow has run on GitHub (Actions tab, see `.github/workflows/nightly-timetable.yml`), you can skip the steps above:

```bash
npm run fetch-timetable                              # reads the repository from the git remote "origin"
TIMETABLE_REPO=owner/name npm run fetch-timetable    # or name it yourself
GITHUB_TOKEN=... npm run fetch-timetable             # only needed if the repository is private
```

This writes `data/timetable.bin` and `data/timetable.shapes.json` (and `data/BUILT.txt`). `npm run web` and `npm run build-web` use the binary file without needing `timetable.json`. A failed or too-small download leaves your existing files alone. On Vercel set the build command to `npm run fetch-timetable && npm run build-web`, so every deploy picks up the latest timetable. The page cannot download the release itself, because GitHub sends no CORS headers for release files.

## Using the engine

```ts
import { TransitEngine, type Timetable } from '@transit/engine';

const timetable: Timetable = JSON.parse(fileContents);
const engine = new TransitEngine(timetable);

const journeys = engine.plan({
  origin: { lat: -33.8688, lon: 151.2093, name: 'Sydney CBD' },
  destination: { lat: -33.8150, lon: 151.0011, name: 'Parramatta' },
  date: '2026-12-03',          // local service date
  departAt: 8 * 3600 + 30 * 60 // seconds since local midnight
});
```

Each journey lists its legs, times, transfers, walking totals and an arrival range. Every leg carries a data status (`scheduled` or `predicted`), so scheduled data is never shown as live.

## Layout

```text
packages/engine/      Timetable types, RAPTOR search, walking estimates, calendars
packages/app-core/    Place search, formatting, address and walking lookups (web and iPhone)
packages/realtime/    Live delay protocol and logic shared by the proxy and the apps (M3)
packages/fares/       Opal fare estimates: fare tables, journey rules, caps (M4)
apps/web/             React + Vite + MapLibre planner (M1)
apps/mobile/          Expo iPhone app (M2 first cut, own npm install)
apps/proxy/           Vercel function that caches TfNSW GTFS-Realtime (M3)
tools/gtfs-compile/   GTFS folders to compact timetable file
tools/bench/          Synthetic network and timing benchmark
scripts/              fetch-gtfs.sh (downloads TfNSW static feeds), pending-tests.sh (all unrun checks)
docs/                 Prompt for a new Claude conversation (claude-prompt.md), roadmap and priorities (roadmap.md), multi-stop planning (multi-stop.md), open questions, architecture plan, TfNSW data sources, live delays, trip sharing, navigation and later-mode specs (walking guidance, road, marine, SwiftUI, music), instructions log
```

## Current status

See `STATUS.md` for what is built and `docs/roadmap.md` for the order of work. Built: engine, GTFS compiler, web planner (M1), iPhone app first cut (M2), live delays (M3), fares (M4), live navigation core and web screen (M5), vehicle view and notes first slice (M5a). Route shapes, the iPhone app and live delays have not been run by a human yet: `npm run pending-tests` is the one command for that.

Live delays need a timetable compiled from the per-mode bundles (`bash scripts/fetch-gtfs.sh modes`) and a deployed or local proxy. Guide: `docs/live-delays.md`.

Known limits, all intentional for now:

- Runs of the previous service day that cross midnight are included (`docs/overnight-trips.md`); runs of the next day are not.
- Trips within a pattern are assumed not to overtake each other (the compiler reports violations).
- Walking uses straight-line distance with a circuity factor. No real footpaths or station interiors yet.
- Live delays are shown, and a re-plan around a delay or cancellation can be requested (v24). Fares are estimates (v27, web only). No accessibility filtering yet.
- Timetable is JSON, with a binary format available (v17). Whether it is small and fast enough on an iPhone 11 is decided on the device.

## Next steps

The order of work, with status and who set each priority, is `docs/roadmap.md`. Open questions waiting for the owner are `docs/open-questions.md`. Anything that needs a key, browser or phone is in `npm run pending-tests`.

(The earlier list here, now done: compile the real feeds, compare with the TfNSW Trip Planner, build the web planner, add the Expo iPhone app, and the Vercel function for live delays, built in v23 and still to deploy and test.)

Progress page: open `docs/progress.html` in a browser (milestones, subtasks, platform tags, pending tests and manual checks). It is updated in every delivery.
