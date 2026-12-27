# Live navigation (M5)

Status: the decision core is built and unit tested (v47). A web screen using it is built (v48) but has not been run in a browser. The iPhone version is not built.

## What exists

`packages/app-core/src/navigation.ts`, pure functions shared by the web and iPhone apps:

- `trackJourney(journey, fix, options?)` takes the journey being followed (with live data applied when there is any), one position fix (`lat`, `lon`, `accuracyM`, `timeSec` on the service-day clock) and returns a `NavState`.
- `legTimeline(journey)` gives the real start and end of each leg: live times for transit legs, and walks that keep their planned length but cannot start before the previous leg ends (a late train pushes the walk after it).
- `describeNav(state, journey)` gives one plain sentence for a banner or spoken prompt.

## What `NavState` holds

- `stage`: one of `before`, `walking`, `waiting` (at or heading for a boarding stop, with `missedVehicle` when the vehicle left while the traveller stood at the stop), `onboard` (next stop, stops remaining, alight time, whether the alighting stop is skipped), `arrived`, `off-route`.
- `risk`: slack in seconds against the next vehicle and a level `ok`, `tight` (under 120 s) or `missed`, judged on the traveller's real position (walking to a stop) or on live arrival plus the change walk (on a vehicle).
- `etaSec`: arrival at the destination from the live timeline.
- `replan`: present when the journey cannot be followed as planned. `reason` is `cancelled`, `disrupted` (from live data), `missed-vehicle`, `will-miss-connection` or `off-route`; `from` and `readyAtSec` are where and when to plan again, to be passed to the planner as origin and departure time (as `replanQueryFor` does for live disruptions).

## Rules worth knowing

- Near a place means within the fix accuracy (limited to 30..200 m) plus 60 m.
- A vehicle counts as missed when the traveller is still near the boarding stop more than 90 s after its live departure.
- A traveller is off route on a walk when they are more than 300 m farther from the walk's end than the walk's own start was, or when the clock says the journey is over and they are not at the destination (more than 400 m away).
- Onboard stop detection looks only at stops within two of where the clock says the vehicle should be, because lines can loop back near the same area. Underground there is no GPS, so on a train the clock does most of the work.
- A re-plan from `will-miss-connection` starts at the next boarding stop, not at the traveller, so the planner picks the next service rather than the one that is being missed.

## The web screen (v48, built, not run in a browser)

`apps/web/src/components/NavigationPanel.tsx`, shown above the journey list for the selected journey:

- "Follow this journey" starts `watchPosition` (`apps/web/src/lib/geolocation.ts`) and asks the browser to keep the screen on. "Stop following" releases both. The position stays in the page's memory and goes nowhere.
- The clock is `serviceClockSec(planDate)` (Sydney seconds on the journey's own day, tested). The state is recomputed on every fix, every 5 seconds, and whenever live data refreshes the journey, so a delay appearing mid-trip changes the advice.
- The panel shows the `describeNav` sentence, the connection slack ("2 min spare" / "1 min short"), and the arrival time. A journey that is not happening now (more than 3 hours before or 2 hours after its times) says so instead of guessing.
- When the tracker asks for a re-plan, a button plans again from the given place and time (`replanFromNavigation` in `App.tsx`); the options are listed and nothing changes until the traveller picks one. Picking one makes it the only journey shown and following continues. Re-plans are never automatic, so a bad GPS reading cannot make the plan jump.
- Selecting a different journey stops following, so a position is never judged against a journey that was not picked.
- "Test without travelling" lets you pretend to be at any place on the journey and to set the clock, to try every stage at a desk.
- Browsers give a position only on https or localhost, so on a phone use the deployed https site, not a LAN address.

## The iPhone screen (v73, written, not compiled)

`apps/ios/TransitPlanner/FollowView.swift`, opened from "Follow this journey" on the journey screen. The decisions are the same code as the web screen, run inside the app's engine (`track` in `packages/bridge/src/index.ts`), so both say the same thing:

- Position from CoreLocation, asked for "when in use" only while the screen is open; it goes to the engine inside the app and nowhere else. The prompt wording is Q33 (proposed).
- The clock is the device time turned into Sydney seconds on the plan's own day by `serviceClockSec`. **Unverified:** that JavaScriptCore in the app has `Intl` time zones; without them the screen shows an error and only the pretend clock works.
- Re-checked on every fix, every 5 seconds and after each live refresh; live times refresh once a minute while the screen is open; the screen stays on.
- More than 3 hours before or 2 hours after the journey it says the journey is not happening now (the web screen's window, now in the bridge).
- "Plan another way" plans again from the place and time the tracker gives, to the same destination. The new journeys replace the list and the person picks one; nothing switches on its own.
- "Test without travelling": pretend to be at any place on the journey and set the clock.

## Not built yet

1. Notifications on the iPhone (the SwiftUI follow screen exists from v73, but says nothing with the screen off; the walking directions screen has done it since v107: background location and audio, not yet compiled), and following a journey from the several-stops screen.
2. Alerts when the screen is off: a web page cannot buzz in a pocket; this needs the iPhone app.
3. Checking the thresholds above against real trips. Every number here is a first guess.
4. Smoothing noisy fixes (ignoring a reading with poor accuracy when a good one is recent).
5. Walking guidance (progress along the path, human-style turn-by-turn, crossing safety) is specified in `docs/walking-guidance.md`; later modes are in `docs/road-navigation.md` and `docs/marine-navigation.md`.
