# Testing: what is automated, and how to run it

One paste runs everything: `run-everything.txt` (given with the delivery; paste it from the project root). It zips the logs, the browser results, and the screenshots onto the Desktop. Optional: `TFNSW_API_KEY` (live feeds), `SKIP_PENDING=1` (skip the long run). **The phone is always chosen by you:** at the start it lists the connected devices by name and you pick one with the arrow keys (or "Skip the phone tests"); it never defaults to a phone, because installing the test build puts an app on whichever phone it runs on. Setting `UDID=...` picks one without the menu, and the command prints the phone's name before it runs. `TEAM` is detected from Xcode (a menu if there are several).

## What runs

| Layer | Where | What it checks | Needs |
|---|---|---|---|
| Unit tests | `npm test` (vitest, 793) | every package: engine, fares, realtime, vehicles, app-core, bridge (also inside the bundled script), proxy, tools | nothing |
| Type check | `npm run typecheck` | every package, and the browser tests | nothing |
| Browser tests | `npm run e2e` (Playwright, 13) | the web app in a real browser: starts, finds places, plans, the map draws, fares, saving trips, walking pace panel, several stops, alternatives after a cancellation, alerts as plain text, "Live data unavailable" and "Service alerts unavailable", the data browser, no page errors, no sideways scrolling, an axe accessibility scan | `npx playwright install chromium` once |
| Browser tests, real data | `E2E_REAL=1 npm run e2e` | the same 13 on `data/timetable.bin` (set `E2E_FROM`, `E2E_TO`, `E2E_DATE`, `E2E_TIME` if Central to Parramatta does not suit) | a downloaded timetable |
| Scripted data checks | `bash scripts/pending-tests.sh` | the real timetable, live feeds, alerts, vehicles, fares, walking graph, web build, proxy, SwiftUI unit tests in the simulator | the key for the live parts |
| SwiftUI unit tests | `xcodebuild test -scheme TransitPlanner` | the engine through JavaScriptCore, golden cases, forms, notes, background modes | a Mac, the phone for the device run |
| SwiftUI screen tests | `xcodebuild test -scheme TransitPlannerUI` | the real app driven in the simulator: opens, plans, opens a journey, swaps, saves a trip, settings, several stops, big text, dark mode, speed limits; screenshots of every screen; Apple's accessibility audit on each | a Mac |

The browser tests run on a tiny test network by default (Alpha, Beta, Gamma Station and Delta Wharf on 8 December 2026, from `packages/bridge/golden/v1`), so they need no key, no proxy and no download.

## What is still yours

Things no program can judge or reach: fares against what Opal really charges, walking outdoors, which end of a train is the front, the spoken directions with the phone locked, how the redesign looks and feels (the screenshots help), the iPhone 11's own timings, and anything needing a real service disruption.

## Reading the results

- Browser: `data/e2e-results.json` and, for a failure, a screenshot, trace and page snapshot under `data/e2e-artifacts`.
- SwiftUI screen tests: the screenshots are exported to `data/ui-screenshots`; each screen's accessibility audit is a text attachment in the same folder. The first run lists issues without failing, to find out what there is; once clean they become failures.
- `data/all-summary.txt` lists what passed, failed and was skipped, and why.
