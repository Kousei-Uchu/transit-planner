# Multi-stop planning (M8)

Status: built as pure logic in `packages/engine/src/multistop.ts` (v62), unit-tested on a fake planner and the engine's fixture network. The web app has a screen for it since v65 (section 7), unverified in a browser. The iPhone app has a screen written in v66 (section 8), not compiled. Timed on the real timetable through the bridge (v63), not in the web app.

## 1. What it does

"Go to A, then B, then C": one request with several places. It returns one journey per hop, chained in time, so each hop starts when the person is ready to leave the previous place. With a free order it also picks the visiting order that finishes earliest.

`planMultiStop(planner, request)` takes anything with a `plan(query)` method, which is `TransitEngine` or a wrapper that adds live data.

## 2. The request

| Field | Meaning | Default |
|---|---|---|
| `origin`, `date`, `departAt` | Where and when it starts. `departAt` is seconds since local midnight of `date`. | required |
| `stops[]` | Places to visit: `lat`, `lon`, `name` | required, 1 to 25 |
| `stops[].dwellSec` | Time spent there | 0 |
| `stops[].notBeforeSec` | Opens at, or not ready before. Arriving earlier means waiting. | none |
| `stops[].arriveBySec` | Must be reached by. An order that misses it is not allowed. | none |
| `stops[].pin` | `first` or `last`, free order only. At most one of each. | none |
| `order` | `fixed` (as given) or `free` (best order) | `fixed` |
| `end` | `last` (end at the last stop), `origin` (go back), or a place | `last` |
| `maxTransfers`, `maxAccessWalkM`, `maxDurationSec`, `maxDirectWalkM`, `live` | Passed to every search | engine defaults |
| `exactUpTo` | Free order: exact method up to this many stops (at most 9) | 6 |
| `maxSearches` | Most journey searches one request may run | 2000 |

## 3. The rules

- **One clock.** Every time in the result is seconds since midnight of `date`, and may pass 86,400 after midnight. A hop that starts after midnight is searched on the next calendar day and shifted back onto the one clock (`shiftJourney`). Each visit records the `searchDate` its hop was searched on, because realtime data for that hop belongs to that date.
- **Each hop takes the earliest arrival.** Ties go to fewer changes. Waiting is always allowed, so arriving earlier never makes the rest of the trip finish later. That makes the earliest arrival the right choice for every hop.
- **A visit:** arrive, wait for `notBeforeSec` if needed, stay `dwellSec`, leave. `departSec = arriveSec + waitSec + dwellSec`. A deadline is checked against the arrival, before any wait.
- **Same place, no search.** A stop within 25 m of where the person already is gets an empty journey and no search.
- **Finish time.** The plan finishes when the person leaves the last stop, or arrives at the end place when there is one. Free order minimises the finish time.
- **Repeated searches are cached** within one request (same from, to and start time), and are not counted.

## 4. Free order

- **Up to `exactUpTo` stops (6), exact.** The search keeps the earliest ready time for each pair of (set of stops visited, last stop), as in Held–Karp. That is exact for the same reason as above: arriving earlier never hurts. The given order is planned first, and any state that is already no earlier than its finish is dropped. Tested against brute force over every order, with dwell times, opening times, deadlines and a return to the start.
- **Above that, a heuristic.** It starts from the given order and a greedy order (go next to the stop you could leave soonest). Then it tries every swap of two stops and every move of one stop, keeping any change that finishes earlier, until nothing improves. It is never worse than the given order. On 15 random 5-stop cases it was more than 15 minutes worse than exact at most 3 times (test threshold).
- **Ties keep the given order.** If the best order finishes at the same time as the given one, the given order is returned, so nothing moves without a gain.
- **The saving.** When the given order works and keeps the pins, the result carries it as `given`, plus `savedSec`. When the given order misses a deadline, `given` is absent.
- **Budget.** When `maxSearches` runs out, the best complete plan found so far is returned, with `budgetExhausted: true`.
- **OR-Tools is not used.** The architecture plan mentioned OR-Tools for large cases. There is no backend, and the stop limit is 25, so the on-device heuristic covers it (Q30).

## 5. Problems it reports

`no-stops`, `too-many-stops` (over 25), `bad-pins` (two stops pinned first or two pinned last), `unreachable` (with the stop's index in the request), `end-unreachable`, `deadline` (stop index, deadline and the arrival it would have had), `no-order-works` (free order: every order fails), and `budget` (the budget ran out before any complete plan).

## 6. Not done yet

- Web: a screen exists since v65 (section 7), unverified in a browser. iPhone: screen written in v66 (section 8), not compiled.
- Not run on the real timetable. **Speed is the open risk.** On 30 random 6-stop cases (fake planner, v62), the exact method ran 332 to 457 searches (worst case 486). The recorded real-data search median is 18.9 ms on the owner's MacBook Air (`STATUS.md`, M0 results). That puts 6 stops at roughly 6 to 9 seconds on a laptop, and slower on an iPhone 11. That is an estimate from two separate measurements, not a run. The worst case is n(n−1)·2^(n−2) + n searches: 52 at 4 stops, 165 at 5, 486 at 6. **Measured in v63 on the real timetable (sandbox, through the bridge):** 4 stops 1.8 s, 5 stops 5.8 s, 6 stops 14.7 s (`docs/ios-native-swiftui.md` 5.1). The app should pick `exactUpTo` from a measured search time (Q31). The library default stays 6 until then.
- Live data is passed through to every hop. Re-planning the rest of a multi-stop trip after a delay is not built.

## 7. The web screen (v65, unverified in a browser)

Built for the web app only. The iPhone screen comes with the SwiftUI app and will reuse the same form logic.

**Where the code is**
- `packages/app-core/src/multiStop.ts`: the form logic, pure functions shared by the web and iPhone apps. `buildMultiStopRequest` turns what was typed into a `MultiStopRequest` (or a list of plain-language problems), `describeProblem` words an engine problem, `viewPlan` turns a `MultiStopResult` into rows to show. Tested in `packages/app-core/test/multiStop.test.ts` (16 tests).
- `apps/web/src/components/MultiStopPanel.tsx`: the form and the result.
- `apps/web/src/worker/planner.worker.ts`: a `multistop` message, so planning runs off the main thread.
- `apps/web/src/App.tsx`: the "One destination" / "Several stops" switch. The start place, date and leave time are the existing fields above the switch and are shared by both modes.

**What the person sees**
- Each stop has a place, "Stay (min)", "Arrive by" and "Not before" (all optional except the place), plus Up, Down and Remove. "Add a stop" appends one, up to 25 (`MAX_FORM_STOPS`).
- "When the last stop is done": finish there, or go back to the start.
- "Find the best order" is off by default. Off, the stops stay in the order typed (Q29). On, the planner may reorder them, and the result says how much sooner the best order finishes than the typed one.
- Exact best-order search is used for up to 4 stops (`EXACT_UP_TO_DEFAULT`, Q31). With more, a good order is searched for but not proven best. The 4 comes from the v63 timings (4 stops 1.8 s, 5 stops 5.8 s) and stays until measured on an iPhone 11.
- Planning runs only when "Plan trip" is pressed, never as you type, because a best-order search can take seconds. Changing any field, or the shared start, date or leave time, removes the old result.
- Result: the finish time, a note on the order, the saving (best order only), then one row per stop with the hop, arrival, any wait, the stay and the "Arrive-by ... met" line. Tapping a row draws that hop on the map; tapping it again clears it. A line at the bottom says how long planning took, how many journey searches ran and which method was used.
- Problems are shown in plain words and name the stop, for example a stop that cannot be reached by its "Arrive by" time says when you would get there.

**Not done**
- Live delays are not applied to multi-stop trips, and the screen says so.
- Not opened in a browser. The checklist item "Several stops" in `scripts/pending-tests.sh` covers it, including a request to note how long a 4 stop best-order plan takes.
- No iPhone screen yet.

## 8. The iPhone screen (v66, written, not compiled)

The same screen as section 7, in the SwiftUI app (`apps/ios`, `docs/ios-native-swiftui.md` section 5.4). No Mac or Swift toolchain was available, so none of it has been built or run. The files parse as Swift; they have not been type-checked.

- `MultiStopForm.swift` is a line-for-line port of `packages/app-core/src/multiStop.ts`: same checks, same error sentences, same result wording. Both apps should say the same thing for the same input. If one changes, change the other.
- `MultiStopModel.swift` holds the form and result. Planning runs only when "Plan trip" is pressed. Any change to the form, to the shared start place, or to the leave time removes the old result, and a result that arrives after a change is dropped.
- `MultiStopView.swift` is the form and result inside the planner's Form. The start place and leave time are the planner's own fields, shared with "One destination". "Arrive by" and "Not before" are a switch plus a time picker, so an unset time is simply off.
- `PlannerView.swift` gets a "One destination" / "Several stops" switch at the top.
- Tapping a result row opens the existing journey screen for that hop. There is no map on the iPhone yet, so nothing is drawn.
- `TransitPlannerTests/MultiStopFormTests.swift` has 17 tests for the form logic, mirroring `packages/app-core/test/multiStop.test.ts`. They need no engine or timetable.
- The bridge call `planMultiStop` was already covered by the golden cases (v64).
- The Timings line shows the whole call and the engine's time for each multi-stop plan, so the iPhone 11 best-order times can be read off the screen (Q31).

## 9. Keeping the Swift copy honest (v95)

The bridge calls `multiStopBuild` (the form in, a request or plain-language problems out) and `multiStopView` (a result and its request in, the rows' words or a problem sentence out) run the shared TypeScript. `MultiStopParityTests.swift` sends the golden forms through both that and `MultiStopForm.swift` and compares errors and requests. Not compiled or run (no Mac). The Swift copy can be deleted once the model calls the bridge; left in place because that is a larger change to uncompiled code. The web map-per-hop is still web-only: the iPhone opens the journey screen, which has its own map.
