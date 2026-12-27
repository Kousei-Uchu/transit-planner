# iOS app: native SwiftUI end goal, and the no-backend rule

Status: **a decision to make, written down (8 December 2026).** The owner's requirement: by the end of the project the iOS app has a **native SwiftUI interface, in Swift, so it is easy to edit in the language he knows best, with all logic still happening in the app so no backend is needed.**

## 1. What conflicts with the current plan

The current iPhone app (M2, sidelined) is Expo and React Native with the shared TypeScript engine. That was chosen over Swift "because the engine must be shared with the web app" (`STATUS.md`, decisions). The new goal keeps "logic in the app" and no backend, but asks for a Swift UI. That separates two questions:

1. **Interface:** SwiftUI. No conflict with the engine, because the interface only needs data in, events out.
2. **Logic:** the engine, fares, real-time decoding and navigation are TypeScript today. They either stay TypeScript and run inside the app, or are rewritten in Swift.

## 2. Options

**A. SwiftUI shell around the TypeScript logic in JavaScriptCore.**
- The logic runs in a JavaScriptCore context inside the app (no server). One engine for web and iPhone, so fixes are made once.
- Swift calls it with plain data (JSON or typed arrays). The UI code is all Swift.
- Unknowns: speed and memory on an iPhone 11. The engine measured 262 to 358 MB of heap in Node on a laptop, which is the same worry the project already has for M2. Whether JavaScriptCore inside a third-party app gets the fast compiler is **not confirmed**; measure, do not assume.
- Background work (location, audio) is native Swift in any case.

**B. Port the logic to Swift.**
- The pieces are separable and small in code size: the timetable decoder (`binary.ts`), RAPTOR search, the walk graph router, fares tables, GTFS-Realtime decoding, `trackJourney`. The data formats (`timetable.bin`, `walkgraph.bin`) are not tied to JavaScript.
- Gains: memory under control (read arrays from the file without building objects, which also fixes the heap problem noted in v17), better battery and speed, no bridge.
- Cost: every rule is written twice unless the web app is dropped or kept on a frozen copy. The 460 tests become a specification to port, and the Trip Planner comparison (`compare-tp`) can run on both to catch differences.

**C. Keep React Native.** Does not meet the stated goal.

**Recommendation (proposed, owner to decide):** build the SwiftUI interface now against a small, stable interface (`plan`, `applyLive`, `trackJourney`, `describeNav`, and so on) implemented by option A. If the iPhone 11 measurements are poor, or when the web app stops being the main place to try things, port the hot parts to Swift one at a time (search first) behind the same interface. This keeps a working app at every step and does not force the rewrite decision early. The interface boundary should be written as soon as this work starts (for example `docs/engine-interface.md`) because both options depend on it.

## 3. What native iOS makes possible (needed by other specs)

- Background location and audio for guidance with the screen off (`docs/navigation.md`, "Not built yet" item 2).
- Audio ducking and spoken prompts at crossings (`docs/walking-guidance.md`, section 3). Headphone listening-mode control has no public API found; see that document.
- Local notifications for "get off at the next stop" and missed connections.
- Lock screen and Dynamic Island progress through Live Activities (the system feature for live progress on the lock screen). Needs checking against the iPhone 11 and the minimum iOS version before relying on it (an iPhone 11 has no Dynamic Island; the lock screen version should still work).

## 4. No backend: what is allowed and where it strains

Owner rules, in order of preference:
1. No server at all.
2. GitHub Gists or repositories may be used to **unify open-data requests** (publish merged, compact data files that the app downloads).
3. A free serverless function on Vercel or GitHub Pages **only at a push**. Not Render or similar.

How that maps to what exists:
- Timetable, shapes, walking graph and (later) road and maritime extracts: built by scheduled GitHub Actions and published as release files (already working for the timetable, v43 to v46).
- **The app cannot download from a private repository without a secret in the app.** The release download in `scripts/fetch-timetable.sh` needed `GITHUB_TOKEN` (v46). A token inside a shipped app can be extracted. Either the data repository (data only, no source) becomes public, or data is mirrored to a public location. A public data repository is fine for open-licensed data (attribution applies) but should be a decision, not a side effect.
- **Live feeds still need the key.** TfNSW realtime needs an API key and a rate limit shared across the key (`docs/tfnsw-data-sources.md`), so phones cannot call it directly. The current answer is the small cached Vercel function (`apps/proxy`). That is the "at a push" case, already in use. It is the one place the no-server preference is bent; it has no database and no user data.
- Open question: can the live part go fully serverless, for example a scheduled GitHub Action that polls feeds and commits a snapshot to a public file? A snapshot every few minutes is far less fresh than the 15-second cache, and Actions has schedule limits. Likely good enough for alerts, not for live vehicles. To be tested before it is promised.

## 5. Order of work (when this starts)

1. Write the engine interface.
2. SwiftUI shell with planner and journey screens on option A.
3. iPhone 11 measurements (memory, search time, start-up).
4. Native navigation features (section 3).
5. Decide on porting, with numbers.

### 5.1 The engine interface (step 1, built in v63)

`packages/bridge` is the whole interface between the SwiftUI app and the engine. `npm run build-bridge` bundles it into one script, `packages/bridge/dist/engine-bridge.js` (about 50 KB). The script has no imports, needs nothing from its host (no Node, no browser, no `TextDecoder`), and sets one global, `TransitBridge`.

**Shape.** Swift creates one bridge, hands it the timetable bytes once, then makes every call as text: `call(method, jsonArgs)` returns a JSON string. Every reply is `{"ok":true,"result":…}` or `{"ok":false,"error":{"code":…,"message":…}}`. Nothing throws across the bridge. Plain data in and out is what section 6.3 step 2 asks for: a later Swift port answers the same calls, and the two can be checked against each other with the same JSON.

| Call | Arguments | Result |
|---|---|---|
| `loadTimetable(bytes)` | the `timetable.bin` bytes (a `Uint8Array`) | same as `info`. A failed load keeps the previous timetable. |
| `info` | `{}` | `interfaceVersion`, `loaded`, `generatedAt`, `stops`, `patterns`, `loadMs` |
| `searchPlaces` | `{query, limit?}` (limit 1 to 50, default 8) | place hits: name, lat, lon, modes, stop count |
| `plan` | a `JourneyQuery` (`packages/engine/src/types.ts`) | `{journeys, ms}` |
| `planMultiStop` | a `MultiStopRequest` (`docs/multi-stop.md`) | the `MultiStopResult` plus `ms` |

Error codes: `not-loaded`, `bad-json`, `bad-args` (with a plain message naming the field), `unknown-method`, `engine-error`. `interfaceVersion` (1) goes up when a call changes in a way the app must notice.

**Swift side (a sketch, not compiled or run: there is no Mac here).** Create a `JSContext`, then `evaluateScript` the bundled file. `objectForKeyedSubscript("TransitBridge").invokeMethod("createBridge", withArguments: [])` makes the bridge. Pass the timetable as a typed array: `JSObjectMakeTypedArrayWithBytesNoCopy` from the JavaScriptCore C API avoids copying 23 MB, but this is **unverified on device**. Every other call passes and returns `String`s, which Swift decodes with `Codable` types that mirror the TypeScript ones. Run all calls on one background thread, because a `JSContext` must not be used from two threads at once.

**Tested here (v63):** the tests call the bridge directly, and also load the bundled script into an empty JavaScript context (Node's `vm`, with no host globals, as a stand-in for JavaScriptCore). The script is the same, but the JavaScript engine is V8, not JavaScriptCore.

**Measured here on the real timetable (v63, this sandbox, not the owner's Mac and not an iPhone):** the bundled script in a bare context loads in about 3.4 to 3.7 s (32,851 stops, 12,506 patterns). A search has a median of 30 to 42 ms (20 searches, Central to Parramatta). Free-order multi-stop with 15-minute stays: 4 stops 51 searches in 1.8 s, 5 stops 159 in 5.8 s, 6 stops 439 in 14.7 s. JavaScriptCore inside an app may or may not get its fast compiler, so these numbers are a floor for doubt, not a forecast for the iPhone 11.

### 5.2 Golden cases (built in v64)

`packages/bridge/golden/v1/` holds `cases.json` and `fixture-timetable.bin`. The cases are 11 calls to the bridge on a 4-station fixture timetable, each with the reply the TypeScript engine gives (timings set to 0). Together they cover every call, walk and transit legs, multi-stop fixed and free, a missed deadline and two errors. `npm run golden` rewrites them after a deliberate engine change. A bridge test fails while the committed files are stale, so they cannot drift silently. This is route 4 of section 6.2: the Swift app replays every case through JavaScriptCore now, and a Swift port of the engine must later give the same replies.

### 5.3 The SwiftUI shell (step 2, written in v64, not built: no Mac here)

`apps/ios`, described for XcodeGen in `project.yml`. XcodeGen generates the Xcode project from a short text file, so no hand-edited `.xcodeproj` lives in the repository. `bash apps/ios/scripts/prep.sh` builds the bridge script, copies it, the timetable and the golden cases into place, and generates `TransitPlanner.xcodeproj`. iOS 17 or later; the iPhone 11 can run it.

- `Engine/EngineBridge.swift` runs `engine-bridge.js` in a `JSContext` on one serial queue, with async calls. It passes the timetable as a typed array without a second copy (`JSObjectMakeTypedArrayWithBytesNoCopy`), and checks the script's `interfaceVersion`.
- `Engine/Models.swift` holds `Codable` mirrors of the engine's JSON. It decodes legs by `kind`, ignores unknown keys, and covers the multi-stop types.
- Screens: a planner (From and To with place search as you type, a time picker, Plan, a journey list) and a journey screen (walk and transit steps). Times are on Sydney time whatever the phone's time zone. A Timings section shows start, load and search times, so the iPhone 11 numbers can be read off the screen. No map, live data or navigation yet. The multi-stop screen was added in v66 (section 5.4).
- `TransitPlannerTests/GoldenTests.swift` checks that every golden reply from JavaScriptCore equals the TypeScript engine's reply, that every successful reply decodes into the Swift types, and that errors arrive as `BridgeError`.
- Checks: `scripts/pending-tests.sh` prepares the app and runs the golden tests in the iPhone simulator when it runs on a Mac with Xcode and XcodeGen. The iPhone 11 list in that script has the on-device checks (timings, memory, a Central to Parramatta search).

**Not verified:** none of the Swift has been compiled. There is no Swift toolchain in this environment. Expect small compile fixes on the first build.

### 5.4 The multi-stop screen (step 3, written in v66, not built: no Mac here)

A "One destination" / "Several stops" switch at the top of the planner. In "Several stops" the person adds stops, each with a place, a stay in minutes, and optional "Arrive by" and "Not before" times, then taps "Plan trip". The order is as typed unless "Find the best order" is on (Q29); exact best-order search is used up to 4 stops (Q31). Results list each stop with arrival, wait, stay and the arrive-by check, and a tap opens the journey screen for that hop. Live delays are not applied. Full description: `docs/multi-stop.md` section 8.

- New files: `MultiStopForm.swift` (port of the web form logic), `MultiStopModel.swift`, `MultiStopView.swift`, and `TransitPlannerTests/MultiStopFormTests.swift` (17 tests, no engine needed). `PlannerModel.swift` and `PlannerView.swift` have small edits.
- `project.yml` needed no change: both targets take every file in their folders.
- The first build will probably need small compile fixes. The files have been checked for Swift syntax only.

### 5.5 The iPhone pass (v69 onwards)

The owner called the app "kinda bare and useless" (8 December) and, asked what lacked, chose missing features, hard to use and looks plain. Order, accepted as "defaults": (1) map and journey card (v69), (2) fares, (3) live delays and alerts with the owner's own TfNSW key (Q4), (4) follow this journey, (5) a visual pass over every screen.

- **Slice 1 (v69, written, not compiled):** `RouteStyle.swift` (chart colours and text colour, ported from `routeColors.ts`), `JourneyGeometry.swift` (lines per leg, start, change and end markers, a padded region; no MapKit so it is unit-tested), `JourneyView.swift` (MapKit `Map` with `MapPolyline` and `Annotation`, then a summary and step list), `JourneyRow` in `PlannerView.swift`, `JourneyMapTests.swift` (5 tests).
- **Limits:** routes are drawn through the stops, not along the route shape (shapes are not on the phone yet). Intercity colours match on the short code only. No live vehicles yet.
- The first build will probably need small compile fixes. The files have been checked by reading only: there is no Swift compiler here.

- **Slice 2 (v70, fares; the Swift part written, not compiled):** the bridge `plan` call returns `fares` beside `journeys` (one `FareEstimate` per journey, with `display` text) and accepts `passenger`, `spentTodayCents`, `spentThisWeekCents`. `Fare.swift`, a remembered "Fare type" picker, a fare line in the list and a sentence on the journey screen. The engine script must be rebuilt (`prep.sh` does it). Not done: the spend boxes for the daily and weekly caps, and fares for the several-stops screen.

- **Slice 3 (v71, live delays; the Swift part written, not compiled):** option B of section 7.2 on the iPhone. The key is pasted in Settings and kept in the Keychain; the phone downloads each needed feed (`liveNeeds` says which, from the modes in the plan) with `Authorization: apikey <key>` and gives the bytes to `loadLiveFeed`; `liveSummaries` returns per-journey and per-leg notes and times. The engine keeps the latest plan and the updates, so a new plan clears them. Refresh is once a minute while the journey list is open (60,000 calls a day is the key's limit; one refresh is at most a handful of calls). Left out: "Find alternatives", live vehicles, refresh while following a journey.

- **Slice 3b (v72, service alerts; the Swift part written, not compiled):** `liveNeeds` also lists the alerts feed (`/v2/gtfs/alerts/all`) when the plan has a vehicle in it, with when the engine last got it; the phone downloads it at most every 5 minutes with the same key and hands the bytes to `loadAlertsFeed`. The decoder is `decodeAlertsLite` (`packages/realtime/src/decode-alerts.ts`), checked against the proxy's decoder on the same fixture. `liveSummaries` adds `alerts`, `alertSeverity` and `alertNote` to every journey. Shown as an alert line in the list, a "Service alerts" section on the journey screen and a marker on each step an alert touches. Alert text is shown as plain text (`Text(verbatim:)`), and only http and https links open. Left out: alerts on the several-stops screen.

- **Slice 4 (v73, follow this journey; the Swift part written, not compiled):** the bridge's `track` call runs `trackJourney` and `describeNav` (`packages/app-core/src/navigation.ts`, the web app's tracker) on a journey of the latest plan, with the engine's live updates applied, and returns the stage, a sentence, the connection risk, the arrival time and a replan request. The phone gives it the position (`LocationFeed.swift`, CoreLocation, when in use) and the device time; the engine turns that into the plan's Sydney clock. `FollowView.swift` shows it, keeps the screen on, refreshes live times once a minute, offers "Plan another way" (the new journeys replace the list and the person picks one), and has the web app's "Test without travelling" controls. Left out: following from the several-stops screen, notifications, learning the walking pace on the phone. Slice 5 follows.

- **Slice 5 (v74, the visual pass; the Swift part written, not compiled):** the screens keep their structure (a `Form`, so the several-stops sections still fit) and gain hierarchy. Planner: From and To share one block with a coloured dot each, a clear button and a swap button; a "Now" button beside the leave time; a full-width "Plan journey" button; an empty state ("Where to?") before the first plan; place suggestions show a symbol per mode instead of the words. Results: each journey is its own rounded card with the times and duration large, line chips, the fare, a **proportional bar** (walks faint, vehicles in the line colour, waits dashed) and up to two labels ("Fastest", "Cheapest", "Fewest changes", "Least walking") given only when the journeys really differ (a fare counts only when every leg was priced). The same bar sits in the journey summary. Follow screen: an icon per stage, orange when the stage is off route, the connection is tight or it is missed, green on arrival. New files: `Theme.swift` (bar, badge and dot views), `JourneyInsights.swift` (the bar, the labels and the stage icons as pure data) and `JourneyInsightsTests.swift` (9 tests, no engine needed). Changed: `PlannerView.swift`, `PlannerModel.swift` (`swapPlaces`), `JourneyView.swift`, `FollowView.swift`. Left out on purpose: custom fonts, an app icon and launch screen, dark-mode tuning beyond system colours, a leg timeline with a vertical line on the journey screen, haptics, and the Settings and several-stops screens (they keep the plain form look). Colours are the system's, so dark mode and larger text should work, **unchecked**.
- **Walking directions (v93, bridge tested, Swift not compiled):** `WalkGuideScreen.swift` and the `walkGuide*` bridge calls; see `docs/walking-guidance.md` section 7.
- **Vehicles and notes (v108, bridge tested, Swift not compiled):** `VehiclesView.swift`, `NotesStore.swift`, the `vehicle*` and `note*` bridge calls and `loadVehicleFeed`; details in `docs/vehicle-features.md` section 14.
- **The iPhone pass is now complete as planned (slices 1 to 5), but none of it has been compiled or run.** The next useful step is a build on a Mac (`npm run pending-tests` on the Mac, then the iPhone 11 checklist); fixing the compile errors that will probably appear comes before any more iPhone features.

## 6. Owner's answers (8 December) and guidance on one engine, or a port that is as mechanical as possible

The owner's words are in `docs/instructions-log.md` (8 December, answers to Q1 to Q5). In short: Swift (option B) would be ideal; no hand double-writing of code; make a port "as simple as physically possible", or automatic; delay the Swift port of the engine until closer to completion to be wise with tokens; keep the React Native app as a reference and stowed away in case of an Android port later; weigh work, tokens and maintainability. **Q2 is answered (8 December, "go for that suggestion"): the plan in 6.3 is approved. 6.1 and 6.2 are guidance.**

### 6.1 How much there is to port (measured on v51, TypeScript lines excluding tests, `packages/*/src`)

engine 2,021; app-core 1,943; realtime 1,004; fares 615; vehicles 209; total 5,792. The search-critical part is `raptor.ts` 649, `walkgraph.ts` 474, `binary.ts` 176, `live.ts` 132 (about 1,430 lines). There are 468 tests. These are line counts, not token costs. The data files (`timetable.bin`, `walkgraph.bin`) and the fare tables are not tied to JavaScript.

### 6.2 The ways to avoid writing it twice

1. **Never port: run the one TypeScript engine inside the SwiftUI app (option A).** Nothing is written twice and a fix is made once for web, iPhone and, through React Native or a JavaScript runtime, a later Android app. Cost: speed and memory on the iPhone 11, and whether JavaScriptCore gets its fast compiler inside an app, are **unmeasured and unconfirmed**. Cheapest in work and in upkeep.
2. **Automatic translation from TypeScript to Swift.** No tool is known to this project that does this reliably for an engine like this one (typed arrays, bit tricks, tight loops); **not researched this session, treat as unverified**. An AI-assisted one-off translation is possible, but then the tests, not the translator, decide whether it is right (route 4).
3. **One core that compiles to every platform** (for example a Rust core with generated Swift, Kotlin and WebAssembly bindings, or Swift compiled to WebAssembly for the web). One source for web, iPhone and Android, which is the real "never write it twice". Cost: one full rewrite first, the web app has to adopt it, new tooling to learn. **Not verified for this project; not recommended now** because it is the most work up front.
4. **Port by hand or with AI, module by module, checked by golden fixtures.** The TypeScript engine writes out a set of fixtures (a list of journey queries with their expected results, fare cases, decoded sample feeds) as plain JSON or binary files. The Swift tests must reproduce them exactly, so each module can be ported on its own and is known to be right when its fixtures pass. When a rule changes later, the TypeScript fixtures change and the Swift tests fail until the Swift is updated, so nothing silently drifts. Not automatic, but nearly mechanical, and each module is a small, cheap piece of work. `compare-tp` (the comparison against the TfNSW Trip Planner) can also run on both.

### 6.3 Decision (Q2, approved by the owner on 8 December), in the order it would happen

1. **Now: port nothing.** When iPhone work starts, build the SwiftUI interface against a small engine interface (`docs/ios-native-swiftui.md` section 5, step 1) implemented by option A.
2. **Cheap preparation that makes a later port much easier:** keep the engine as plain functions with plain data in and out (mostly true already), and add a small script that writes the golden fixtures (route 4). Do this when the iPhone work starts, not before.
3. **Measure on the iPhone 11** (memory, search time, start-up, battery).
4. **Decide the port with those numbers, closer to completion, one module at a time, search first.** If option A measures well, the cheapest and easiest to maintain choice is to never port; the port is then an optimisation, not a goal. Option B stays the owner's stated ideal.
5. **React Native app (M2):** do not resume it. Keep `apps/mobile` as a reference, and when the SwiftUI app can do what it does, stow it (a git tag such as `m2-react-native-v22`, or an `archive/` folder; the owner can pick later). It is also the likeliest quick start for an Android app, since React Native can build for Android (**unverified for this project**).

## 7. Getting data onto the phone (answers, and options waiting for a pick)

Owner's words are in `docs/instructions-log.md` (8 December, both rounds). Nothing in this section is built. Facts not checked are marked *unverified*.

### 7.1 Getting the data onto the phone (Q3 and Q26 answered: public data-only repository)

Answered: the data repository is private and data-only; the way in is not a GitHub PAT (a custom token is fine, a PAT only if there is really no other way); limited strictly to that data.

The situation in plain words: every night a GitHub robot builds fresh timetable and walking-map files and saves them in the private repository. The website gets them automatically (the nightly redeploy hook, X2, built and not yet run), so the web page needs nothing more. The phone needs them too, but a private repository only opens with a GitHub login, and a login should not live inside an app because it can be pulled out.

Options (the owner's own ideas were "bake it in" and "save to the user's files"):
- **A. Ship the data inside the app.** No login, nothing to steal, works with no network. The data is only as fresh as the last time the app was built onto the phone.
- **B. A, plus updates from your own website at a long secret address.** The phone saves the newest files in the app's own files folder. The "token" is part of the address (change the address to cancel it). No function and no GitHub login. Anyone who learns the address could download the files, which are derived from open data. Size limits for files on Vercel were not checked (*unverified*).
- **C. Updates through the small function with a custom token.** The function holds a read-only GitHub token for that one repository, and the app only holds a custom token you can replace. Needs the function deployed (see Q4 option A). *The download-link behaviour and Vercel's response size limit (about 4.5 MB) are unverified.*
- **D. A read-only GitHub token for that one repository inside the app.** The owner's "very much not ideal" last resort.

*Proposal (default if the owner agrees):* A now, B added later if fresher data is wanted without rebuilding the app, C only if the function is deployed anyway, D last. Plain version: the phone gets a copy of the data inside the app when it is installed; nothing to log in to, nothing to steal. The cost is that the copy is as old as the last install, and rebuilding the app onto the phone refreshes it.

**Owner, fourth round (8 December):** "maybe just go for the github PAT, or a better option might be to deploy on github pages, and download with a custom Access Token, like an API key, for specifically this app, not for github. doesn't need to be mega strong. also, does this data even need to be this gated?"

Answers (facts from `docs/tfnsw-data-sources.md` and `docs/walking-graph.md`):
- **Does the data need to be gated? Probably not.** The timetable is TfNSW open data under a Creative Commons Attribution licence (attribution is required in the app; read the licence page once, `https://opendata.transport.nsw.gov.au/datalicence`). The walking graph is OpenStreetMap (ODbL: attribution, and databases derived from it stay open). The thing that must stay secret is the TfNSW API key, and that is not in this data. Reasons to gate anyway are about not being a free download host and keeping the project tidy, not about the licences.
- **GitHub Pages with an app token:** Pages serves plain files and cannot check a token, so the "token" would only be a secret inside the address. Also, as far as I know (*unverified*), Pages for a private repository needs a paid GitHub plan, so on a free plan it means a public repository anyway.
- **A GitHub token in the app:** fine on the owner's own devices. Use a fine-grained token limited to the one repository, read-only. It expires (*lifetime limits unverified*), so it needs renewing, and when it expires the app would quietly keep the data it already has.

Options now: (1) a public data-only repository: nothing to log in to, nothing to expire; the nightly workflow would publish into a second repository. (2) Keep it private with the read-only token in the app. (3) Bundle only, while developing; the Mac's `fetch-timetable` already uses the owner's own token.

*Proposal:* (3) now; (1) when the phone should refresh itself, after reading the licence page.

**Decision (owner, fifth round, 8 December): "Eh, doesn't matter to have it. just do a public repo i guess."** Option (1): a public, data-only repository, no token at all (work item X6). Attribution stays with the data, and the licence page is read once before the first public publish. Until X6 is built, the Mac keeps using `fetch-timetable` as it does now.

### 7.2 Live data (Q4 answered: option D)

What live data is: where trains and buses are right now, and delays. TfNSW gives it only to someone with a key. A key allows 60,000 calls a day and 5 a second, shared across everything on that key (`docs/tfnsw-data-sources.md`). One live feed asked every 15 seconds is 5,760 calls a day.

What exists today: the small Vercel function (`apps/proxy`, built in v23) is **built but not deployed** (`docs/live-delays.md`, "Deploying (not yet done)"). On the owner's Mac, `npm run web` runs the same proxy inside the dev server with the key in the shell, so live data already works there for the owner.

Owner: "It's fine if the user has to supply their own token, thats not a massive deal."

Options:
- **A. The small function (what the design uses).** Your key lives on the function; every phone gets the shared copy. One key serves everyone, but the function must be deployed, and anyone who knows its address can spend your daily allowance (keep the address private). This is the "at a push" exception to the no-server rule.
- **B. Bring your own key.** Each person pastes their own free TfNSW key into the app's Settings and the phone asks TfNSW directly: no function, no server, and each person has their own 60,000 a day. The cost is that each person needs a free TfNSW account. If the app ever goes public that is friction. A web browser may be blocked from calling TfNSW directly (*unverified, untested*), so the web page would stay on option A or on the Mac's dev proxy. The decoding code already lives in the shared `packages/realtime`.
- **C. A scheduled GitHub robot saves a snapshot file.** No server, but the copy is minutes old and GitHub's schedule is not exact: fine for "line closed" alerts, too slow for "your train is 2 minutes away".
- **D. Support A and B both, switchable in Settings.** The small cost is one setting and a second way to fetch.

**Decision (owner, 8 December: "go for D, so basically your plan exactly"):** D, starting with B on the iPhone (nothing to deploy), keeping A built for the web page and for later, and C only for alerts if ever wanted.

## 8. Regional scope and adaptive resource use (owner, fourth round, 8 December; proposed design, nothing built)

### 8.1 Scope (Q6 answered)

Owner: "C, and regional trains + coaches from day dot." First release: all TfNSW modes in Greater Sydney, plus regional trains and coaches (NSW TrainLink, the `nswtrains` feed; `bash scripts/fetch-gtfs.sh regional` already fetches NSW TrainLink and regional buses) from the start (work item X4).
- Today the compiler crops to a Greater Sydney box (`docs/architecture-plan.md`), and the live checks do not judge the regional feeds because of that crop. The crop has to be widened.
- The Complete GTFS bundle includes regional routes (`docs/tfnsw-data-sources.md`).
- **Clarified (owner, fifth round: "sorry I meant coaches. It should support ALL modes of public transport."):** every mode of public transport. The assistant reads this as including regional buses. Modes without a found source yet (Parramatta and Newcastle light rail, Manly Fast Ferry; paths unverified in `docs/tfnsw-data-sources.md`) are part of X4.
- **Decided (Q27 b, owner: "A or C for now, your choice. Then B as an \"extras\""):** fares for regional trains and coaches are probably not Opal (*unverified*). For now those trips show "fare not estimated" with a link to the NSW TrainLink booking page (option C; the page to link to is still to be checked). Real NSW TrainLink fare rules (B) are an "extras" feature (X7).

- **v124:** the crop is widened, the regional feeds are in the nightly build and their fares are marked not estimated. Not run on real data. transportnsw.info says Opal cards cannot be used on NSW TrainLink Regional services; booking page: https://transportnsw.info/regional-travel/booking-information/regional-tickets

### 8.2 Devices and adaptive resource use (X5)

Owner: "the iphone 11 is just a low-end, like the lowest the app must *support*. it will mainly be running on a 14 pro. If it's really that big of a deal, dynamically handle resource usage relative to what's available to use."

Known: the engine used 262 to 357 MB of heap on a laptop for Greater Sydney only (`STATUS.md`, v17 and v33 notes). How much the regional data adds has not been measured; measure first.

*Proposed design:*
1. **Same data files on every device; only loading differs.** A profile (low, normal, high) is picked automatically and can be overridden in Settings.
2. **Read the device's budget at start-up.** iOS can report how much memory the app may still use (`os_proc_available_memory`, *unverified here*); a web page may report approximate device memory (*unverified*).
3. **Two tiers of data.** The Greater Sydney core, all modes, is always loaded. The regional pack (everything outside the core box) is loaded when a search touches it, or always when the budget allows. On a tight budget it stays on disk, loads for a search and unloads after.
4. **Cheaper memory.** Read arrays straight from the file instead of building objects (noted in v17), so the cost follows the data size, not the object count.
5. **Degrade, never crash.** If the budget is still too low, narrow the search window first, then drop low-use detail such as route shapes, and say so on the screen.

