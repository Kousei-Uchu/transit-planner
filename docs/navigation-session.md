# Live navigation session (M18): "Follow" the way Waze does it

Owner, 12 December 2026: "Follow is kind of missing the point. The goal is for it to be like how Waze does it. You click follow, and it then opens like a live navigating view, starts a Navigation session so it shows up on the dynamic island and lock screen and can be viewed while locked."

This replaces the current Follow screen (a list with a banner and pretend-position controls). It builds on what exists: the tracker core (`track`, M5), the walking guide (`walkGuide*`, M5c), spoken directions, and the background modes `location` and `audio` (v113).

## 1. What the owner sees

Tap **Follow** on a journey. The screen becomes a full-screen navigation view and a session starts:

1. **Map**, full bleed, following the person's position and heading, with the journey line drawn and the vehicle arrows already built for M5a.
2. **Instruction banner** at the top, big and plain: the next thing to do and how far or how long (for example "Walk 200 m, turn left onto Pitt Street", "Wait for the 17:12 T1, platform 16, 4 min", "Stay on, get off at Parramatta in 3 stops", "Change here: walk to platform 4").
3. **Bottom bar**: arrival time, minutes left, progress, and a small menu (mute, end, show steps).
4. **Alerts in place**: off route, a delay that breaks a connection, a cancellation. These show as a banner with the replan offer already built (`replanQueryFor`): never switches routes by itself.
5. **Practice mode** (the current "Test without travelling" controls) moves into a small "Practice" menu in the bottom bar, so it can still be tested at a desk.

The stage logic is the existing one: before leaving, walking, waiting, on board, changing, arrived.

## 2. The session

A `NavigationSession` object, owned by the app (not the screen), so closing the screen does not stop it:

- owns location updates (when-in-use plus the existing background `location` mode, so it keeps running while locked),
- feeds each fix to the engine (`track`, and `walkGuideStep` while on a walking leg), the same calls the Follow screen makes today,
- owns spoken directions and haptics (the existing speaker),
- owns the Live Activity (section 3),
- ends on arrival, on "End", or after a long time with no movement (so the lock screen does not show an old trip).

Only one session at a time. Starting a second asks first.

## 3. Dynamic Island and lock screen (Live Activity)

ActivityKit. It needs things the app does not have yet:

- a **Widget Extension target** (for example `TransitPlannerLive`) that draws the Live Activity,
- `NSSupportsLiveActivities = YES` in the app's Info.plist (in `project.yml`, with the background modes),
- one shared file, `TripActivityAttributes.swift`, in both targets,
- the extension embedded in the app and signed with the same team (the phone step of `run-everything` already signs with `-allowProvisioningUpdates`).

Content (all small, so it updates cheaply):

| Part | Holds |
|---|---|
| Fixed (attributes) | destination name, the journey's route chips (for example T1, 389) |
| Changing (content state) | stage symbol, headline instruction, second line, arrival time, minutes left, progress 0 to 1, a tone (normal, late, problem) |

- **Lock screen and notification banner**: headline, second line, progress bar, arrival time.
- **Dynamic Island, compact**: stage symbol on the left, minutes left on the right. **Minimal**: the symbol. **Expanded**: the headline, progress and arrival time.
- Updates are made by the app, from the session, while it runs in the background on location updates. No server and no push token (nothing leaves the phone, as the rest of the app). Updates are limited to when something changes (stage, instruction, minute), not every fix.
- Ends with a final "You have arrived" state, then goes.

Apple limits (a live activity runs for a limited number of hours, and the system can throttle updates) are **unverified here**; check the current ActivityKit documentation when building N2.

## 4. Build order

**Status (v120): N1 compiled (v119 run); N2 written, not compiled** (`TripLiveActivity.swift`, `TransitPlannerLive/`, `Shared/TripActivityAttributes.swift`; ending after a long time with no movement is not built). **N1 (v118):** `NavigationSession.swift`, `NavigationScreen.swift`, `FollowView.swift` (now the "Steps" sheet with Practice), the resume bar on the home screen, and `testFollowOpensTheNavigationScreen`. The answers taken for the open questions below: the old Follow list is kept as the Steps sheet (question 1); the walking guide on its own does not yet share the session (question 2). The session shows no spoken directions of its own yet (the walking guide still speaks on its own screen).


| Step | What | Tested by |
|---|---|---|
| N1 | `NavigationSession` and the full-screen navigation view, using the existing tracker and walking guide, with Practice mode | Swift unit tests with a scripted position feed; the screen test in the simulator |
| N2 | Widget Extension and the Live Activity, started and updated by the session | Simulator (it can show Live Activities); the Dynamic Island look is the owner's to check |
| N3 | Phone check: locked, in a pocket, outdoors; battery use; spoken directions over the lock screen | Owner, on a real trip (nothing automates this) |

N2 changes the Xcode project (a second target), so a mistake there can stop the whole app building. It is done on its own, not mixed with other work.

## 5. Open questions

1. Keep the old Follow list as a "Steps" sheet inside the navigation view? Proposed: yes, one tap from the bottom bar.
2. Should the session also run for a walking guide started on its own (from the Journey screen)? Proposed: yes, the same session, so one banner and one Live Activity.
3. A "Watch" or "Car" display is out of scope.
