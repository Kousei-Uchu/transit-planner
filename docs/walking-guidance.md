# Walking guidance (M5, next slice of live navigation)

Status (9 December, v88): **the web screen and the session logic that drives it are built (section 6); the iPhone screen and background audio are not.** Earlier status: **steps 1 to 3 of section 4 are built as pure, unit-tested logic (8 December 2026): path progress (`progressAlongPath`, v50), manoeuvres and instruction wording (`packages/app-core/src/guidance.ts`, v59), and crossing-prompt decisions (`packages/app-core/src/crossings.ts`, v59). Nothing calls them yet: no screen, no audio, and the walking graph does not yet supply the features they need (section 5).** It extends the decision core in `docs/navigation.md` (`trackJourney`, `describeNav`) and the walking graph in `docs/walking-graph.md`. Requested by the owner on 7 December (verbatim in `docs/instructions-log.md`).

Scope: walking legs inside a transit journey and walk-only journeys. Driving, cycling and boating are in `docs/road-navigation.md` and `docs/marine-navigation.md`.

## 1. Progress indication

What the traveller should always be able to see (and hear on request):

- Journey progress: a bar from departure to arrival, with leg boundaries marked and a "now" marker. Fraction is by planned time, corrected by live times from `legTimeline`.
- Leg progress: for a walk, metres or minutes left along the routed path (not straight line); for a vehicle, "stop 4 of 9", next stop name and live arrival.
- Time left to destination (`etaSec`) and the spare time against the next vehicle (`risk.slack`).
- Progress along the path needs the position **snapped to the walk's polyline**. `trackJourney` today only compares distances to the leg's ends. New pure function proposed: `progressAlongPath(path, fix)` returning distance along, distance left and cross-track error. The cross-track error also improves off-route detection (the current rule is a first guess).

## 2. Turn-by-turn instructions in a human style

Goal: instructions a person would say, not a list of metres. The walking graph only keeps a time penalty for crossings today (`walkgraph.ts`); for instructions it must also keep, per node and way, what the thing is. See section 5.

### 2.1 Reference ladder

For each manoeuvre the generator picks the first reference that exists and is easy to see, in this order:

1. **A landmark that is visible without looking for it**: traffic lights, a signalised or zebra crossing, a station entrance or exit, a big building, a park edge, a named venue from the OSM data already on the device. Examples: "At the next lights, turn left", "Cross at the zebra crossing, then turn right".
2. **A count of simple things**: "Take the second street on the right", "the exit after next".
3. **Time**: "In about a minute, turn left", "Get ready to turn left very shortly".
4. **Distance**, only when short and obvious ("in 50 metres") or for a long straight ("Keep going for about 800 metres, about ten minutes").

Street names are used only where they are easy to confirm (slow street, name on a sign at that corner) and never as the only cue on a long or fast stretch. **Built in v80 (section 4): only in the "now" stage, only for residential, living and pedestrian streets.**

### 2.2 Phrasing rules

- Three stages per manoeuvre: early heads-up ("In about two minutes you'll turn left at the lights"), a prepare cue ("Get ready to turn left"), and the action ("Turn left now"). Fewer stages on short legs.
- Never announce two manoeuvres in one sentence unless the second is within about 15 s ("Turn left, then right at the next corner").
- Say what the traveller can do next on straights ("Keep going, nothing to do for the next 5 minutes") so silence is not mistaken for a fault.
- Stations: use the exit names and platform numbers the timetable already has ("Take the Pitt Street exit").
- Everything is generated from structured data into text templates; the text is plain, so VoiceOver and speech synthesis can read it. Language: Australian English first.

### 2.3 Pure-logic shape (proposed)

- `buildManoeuvres(path, features) -> Manoeuvre[]` with kind, bearing change, position, and the best reference from the ladder.
- `instructionFor(manoeuvre, stage, context) -> {text, spoken}`.
- Tested with fixture paths; the wording lives in one table so it can be edited without touching logic.

## 3. Uncontrolled road crossings: audio ducking and listening mode

The owner's idea: when the walk crosses a road with no signals, duck the audio and switch the headphones to transparency so the traveller can hear oncoming cars.

### 3.1 What counts as an uncontrolled crossing

- OSM `highway=crossing` nodes with `crossing=uncontrolled` or `unmarked`, and (setting) `zebra` or `marked` without signals.
- **Implicit crossings**: where the routed walk crosses a road way with no crossing node at all. Treated as uncontrolled when the road class is above a threshold (default: anything above a service road or a path). **Built in v79 with the default set to residential and above (see section 4).**
- **Signalised crossings (`traffic_signals`) count by default** (owner, 8 December: "signalled crossings should count by default, but can be toggled off"). Not covered: grade-separated (bridge, tunnel, subway).
- The full list of walking situations that ask for listening, each one a setting, is in section 3.5 (the assistant's own logic, as the owner allowed).
- The data is only as good as OSM. The app must never tell the traveller a crossing is safe; it only adds a prompt to listen.

### 3.2 When it fires

- Lead time, not a fixed distance: start about 6 seconds before the crossing at the current walking speed (minimum 15 m), so GPS error and a fast walker are both covered. Ends 10 m after the far kerb or when the position is past it.
- Needs the position snapped to the path (section 1). With poor accuracy (over about 30 m) the prompt fires early rather than late.

### 3.3 What it does (a ladder, because the strongest step may not be possible)

1. **Duck audio.** Lower the app's own audio, and ask iOS to lower other apps' audio (an audio session with the duck-others option while a short spoken prompt plays, as navigation apps do). Restore the volume after the crossing. *To verify on a device.*
2. **Spoken prompt:** "Crossing ahead. Listen for traffic." Short, same words each time, once per crossing.
3. **Haptic tap** on the phone (and watch if present).
4. **Transparency mode (headphones).** **No public iOS API was found for setting AirPods listening modes.** Apple developer forum questions about it (for iOS and macOS) describe only the manual route, which is a user-made Shortcut, and no answer with a supported API was seen. Treat this step as unavailable until shown otherwise:
   - Build a `ListeningModeController` interface with a default implementation that does nothing, so steps 1 to 3 always work.
   - An experimental implementation can run a user-installed Shortcut. Running a Shortcut from an app normally switches to the Shortcuts app, which would be unacceptable mid-walk, so this needs testing on a device before it is offered.
   - If a mode is changed, remember the previous mode and restore it afterwards. Never report "transparency on" unless the change was confirmed.
   - **Owner (8 December): the transparency step is not needed.** Steps 1 to 3 are the feature ("that equivalent is fine"). The `ListeningModeController` hook stays as an optional extra.
5. Everything is a setting: on/off per step, which situations count, what is said (or nothing), volume duck level (sections 3.5 and 3.6).

### 3.4 Constraints

- iOS only. A web page cannot control other apps' audio, headphones or background location.
- Needs background location and the background audio mode on iOS (for the screen-off case in `docs/navigation.md`, item 2). **Written in v107 for the walking directions screen, not compiled:** `UIBackgroundModes` audio and location in `apps/ios/project.yml`, `LocationFeed.start(background:)`, and `WalkSpeaker` keeps the audio session on while speaking. Only with the screen open and "when in use" permission; no "always" permission is asked for. `BackgroundModesTests` fails if the modes do not reach the Info.plist (fallback: add them by hand in Xcode, Signing & Capabilities, Background Modes).
- Privacy: the position stays on the device (as the web screen already does).
- Failure rule: if the position is stale or inaccurate, prompt early; if the crossing data is missing, say nothing rather than guess.

### 3.5 Which walking situations ask for listening (proposed; the owner left the logic to the assistant)

Owner, 8 December: "you can use your own logic to determine what kinds of foot-traversal conditions require the user's auditory awareness". The aim is the situations where something fast, heavy or quiet can reach the walker and headphones hide it. Each row is a setting. "Firm" and "gentle" are two prompt strengths (3.6). Nothing says a place is safe.

| Situation | How it is found | Default | Why |
|---|---|---|---|
| Unmarked or uncontrolled crossing | OSM crossing nodes tagged `uncontrolled` or `unmarked` | On, firm | No signal protects the walker |
| Zebra or marked crossing without signals | `zebra`, `marked` | On, firm | Drivers must give way, but not all do |
| Signalised crossing | `traffic_signals` | **On, gentle (owner: on by default, can be switched off)** | Turning vehicles, and signals that change mid-crossing |
| Implicit crossing | The routed walk crosses a road way with no crossing node | On, firm, for roads above a service road or path | Mapped crossings are incomplete |
| Slip lane or turn lane | Crossing on a link road (`*_link`) | On, firm | Vehicles are looking the other way and often do not stop |
| Rail crossing | Level crossing; tram or light rail tracks crossed at street level | On, firm, own wording ("Rail crossing ahead. Listen for trains.") | Quiet, fast and cannot stop |
| Busway or bus lane crossing | Busway and bus guideway tags | On, firm | Buses have the right of way and the lane may look like a footpath |
| Walking on a road with no footpath | Route uses a road way with no footway or sidewalk | On, firm, once at the start of the stretch | Traffic comes from behind |
| Shared path with bikes or scooters | Foot and bicycle both designated | On, gentle (chime or haptic only) | Riders approach quietly from behind |
| Driveway or car park entrance across the path | Service road crossing the footway | Off | Too frequent; turn on if wanted |
| Bridge, tunnel, subway | Grade-separated | Never | No road to cross |

Rules that stay: the prompt fires once per crossing, a short quiet gap (default 8 seconds) stops prompts stacking, nearby situations are combined into one prompt, and missing data means silence, not a guess.

### 3.6 Configuration (owner: "make sure it's easy to configure what it says, or if it says anything, or just how it behaves in general")

- **Master switch:** the whole crossing feature can be disabled (owner, 8 December: "allow it to be disabled as a whole"). When it is off, nothing ducks, speaks, chimes or taps for crossings.
- One small settings object, stored on the device and editable in the app. A pure function in `app-core` decides the prompt from the settings and the situation, so it can be unit tested with no phone (the audio, haptics and ducking are the thin native layer on top).
- **Per situation (3.5):** on or off, strength (firm or gentle), and how it is delivered: spoken, chime, haptic, or silent.
- **What it says:** each situation has its own wording, editable, with placeholders such as the road name and distance. **Empty wording means it says nothing** for that situation (haptic or chime can still fire). Defaults: firm "Crossing ahead. Listen for traffic."; gentle "Crossing ahead."; rail "Rail crossing ahead. Listen for trains."
- **Behaviour:** lead time (default about 6 seconds, minimum 15 m), distance after the far side (default 10 m), volume duck level, quiet gap between prompts, combine radius, haptics on phone and watch on or off.
- **Presets:** Standard (the defaults above), Quiet (haptic only), Cautious (everything on, speaks, longer lead time), and Custom.
- Safety rules do not move with settings: it never says a crossing is safe, and with poor position accuracy it prompts early rather than late.

**Settings built in v126:** master switch, per-situation on or off and wording, on web and iPhone (`applyCrossingPrefs`). Not built: strength, delivery, lead time, distance after, duck level, quiet gap, combine radius, and the chime sound.

**v127:** delivery per situation, lead time and the chime are built. Not built: strength, distance after, duck level, quiet gap, combine radius.

**v128:** strength, quiet gap and distance after are built. No setting is offered for duck level or combine radius.

## 4. Order of work

**Built in v59 (pure logic, tests in `packages/app-core/test/guidance.test.ts` and `crossings.test.ts`):**

- `buildManoeuvres(path, features, options)`: finds turns (a heading change of 30 degrees or more; a curve of small steps counts as one turn, capped at 40 m so a long winding path does not), then picks each turn's reference by the ladder in 2.1 (landmark within 25 m, then "the second street on the right", then time, then distance). `instructionFor(manoeuvre, stage, context)` gives the text and a spoken version for the early, prepare and now stages, chains a second turn only when it is within about 15 seconds, and reads every phrase from `GUIDANCE_WORDING`. `keepGoingText` reassures on straights over two minutes. `nextAnnouncement(manoeuvres, alongM, state)` decides what to say now, each stage once, skipping the early cue when the previous manoeuvre was closer than two minutes.
- `decideCrossingPrompt(situations, fix, settings, state, now)`: the 3.5 table as settings (`standardSettings`, with the Quiet and Cautious presets), a master switch, lead time of about 6 seconds and never under 15 m, early firing when accuracy is poor, unknown or the fix is stale, a quiet gap, nearby situations combined, each prompt once, a "zone" flag for keeping audio ducked, and wording that claims safety is refused.
- **Choices made without asking, easy to change:** a turn is 30 degrees or more; "the lights" for signalised crossings; the early cue at two minutes, prepare at 15 seconds, now at 4 seconds; the Cautious preset (lead 10 s, 15 m after, driveways and shared paths on); the words "safe", "safely" and "clear" are blocked from crossing wording.
- **Built in v76:** the walking graph keeps crossing kinds per node (signals, zebra, marked, uncontrolled, unmarked), and a routed walk lists the crossings along it with their distance (`WalkRouter.walk(...).crossings`; `crossingSituations` and `crossingFeatures` in `packages/app-core/src/walkFeatures.ts` turn them into what `decideCrossingPrompt` and `buildManoeuvres` read). Tested on synthetic maps only. A road the route crosses with no crossing node is **not** found, so no prompt there means "nothing mapped", not "nothing there"; the `implicit` kind is still unbuilt.
- **Junction sides built in v77:** `WalkRouter.junctionsAlong` / `walk(...).junctions` find the streets that leave a route (left, right or both) from the graph alone, so no new data and no file change; `junctionFeatures` hands them to `buildManoeuvres`, and a test shows a routed walk giving "the third street on the left". **Known weakness (fixed in v78, below):** with a v77 file every footpath, driveway and crossing footway meeting a road counts as a street. Unchecked on real data.
- **Road class and bridges/tunnels built in v78:** every edge of the graph keeps a road class (path, service, pedestrian, local, collector, arterial, main, trunk, or unknown) and bridge and tunnel bits (file format `WGR3`; `WGR1` and `WGR2` still load). Junction counting now skips a side way below `junctionMinClass` (default: pedestrian, so footpaths, sidewalks, crossing footways, tracks and service lanes are not streets); an unknown class counts, a way the route runs along always counts, and a file without classes counts everything as in v77. A test shows "the second street on the left" where v77 would have said third. **Not yet used:** implicit crossings (a road crossed with no crossing node) and the grade-separated rule, which only have the data now. **Unchecked on real data:** whether laneways tagged `service` are streets people would count is a guess. Needs `npm run build-walkgraph` again (no new download).
- **Implicit crossings built in v79:** `WalkRouter.implicitCrossingsAlong` / `walk(...).implicitCrossings` find where the route goes straight across a road with no crossing node mapped: the way in and out are both smaller than a road, neither is on a bridge or in a tunnel, the route carries on within 60 degrees of straight, and roads (not on a bridge or in a tunnel) leave on both sides. A mapped crossing stays in `crossings`, never here. `implicitCrossingSituations` (`walkFeatures.ts`) gives them to `decideCrossingPrompt` as the existing `implicit` kind, which has its own setting; they are not offered as landmarks. **Default road threshold is `local` (residential and above), not the literal "above a service road or a path":** pedestrian streets are left out because they have no traffic to listen for; `implicitMinClass: ROAD_CLASS.pedestrian` gives the literal reading. **Misses:** a path and road that share no node, and a path that meets the road on one side only. **Possible false positives:** a path joined to a road it does not really cross. Needs the v78 graph file (no road classes in older files, so nothing is found). Unchecked on real data.
- **Street names built in v80:** every edge keeps the way's `name` (a shared name table and one id per edge, file format `WGR4`; `WGR1` to `WGR3` still load). `WalkRouter.streetsAlong` / `walk(...).streets` cut a walk into stretches by name (with class and metres along); `streetSpans` (`walkFeatures.ts`) marks a stretch slow when it is residential, living or pedestrian; `attachStreets` (`guidance.ts`) adds `onto` to a turn that leads onto a named slow street (the stretch starts within 20 m of the turn and carries on 15 m or more, and the name differs from the street just left). Only the "now" stage says it ("Turn left onto George Street now."); the early and prepare stages keep the landmark, count, time or distance ladder, so a name is never the only cue. Fast streets (collector and up) never get a name, as the spec asks. The spoken form spells out a last-word abbreviation (St, Rd, Ave and so on) and leaves a leading "St" alone. The iPhone bridge has no `TextEncoder`, so UTF-8 is written by hand. The v80 limit (a sidewalk usually has no name, so turns along sidewalks got none) is addressed in v81, below. Not run on real data; the size of the new file is not measured.
- **Sidewalks named after the road beside them, v81:** at build time an unnamed footpath edge (not a crossing footway) takes the name and road class of the nearest named road segment that runs within 25 degrees of parallel, that its midpoint projects onto (not past the road's end), on the same level (ground, bridge or tunnel), within 20 m for `footway=sidewalk` and 10 m for other paths (`BESIDE_DEFAULTS`). Roads count from pedestrian streets up; service lanes and paths never lend a name. Kept in file format `WGR5` as two per-edge arrays; `streetsAlong` uses them and marks the stretch `beside: true`; `besideNames: false` turns it off. Since the road's class is borrowed too, the "slow streets only" rule is unchanged: a sidewalk of a main road is still not named aloud. **Possible wrong names:** a park path within 10 m of a street, or a sidewalk on the far side of a narrow building. **Misses:** a sidewalk drawn more than 20 m from its road, or a road segment shorter than the gap. Not run on real data.
- **Landmarks, first slice, v82: station entrances.** Nodes tagged `railway=train_station_entrance` or `railway=subway_entrance` are kept with their own name (file format `WGR6`, a sparse list). `WalkRouter.landmarksAlong` / `walk(...).landmarks` give each one the route passes through or that is one short edge (15 m) off it, once. `landmarkFeatures` (`walkFeatures.ts`) makes them `station_entrance` features, which the ladder in 2.1 uses first; the phrase depends on the mapped name (none, already says entrance or exit, ends in Station, or anything else), all in `GUIDANCE_WORDING`. **Limit:** the downloaded tiles hold only nodes of walkable ways, so an entrance mapped as a lone node is missed, and buildings, parks and venues are not in the data at all (Q34). Not run on real data.
- **Landmarks, second slice, v83 (Q34 "defaults"):** `scripts/fetch-landmarks.sh` downloads station entrances, named parks and named public buildings into `data/osm-landmarks/`; `buildWalkGraph` keeps them as points (outlines every 25 m) in `WGR7`; `landmarksAlong` reports one within 25 m of a route node at its first, closest and last place; app-core words a named one "at Hyde Park". Not run on real data.
- **Rail crossings, v85:** a node tagged `railway=level_crossing`, `crossing` or `tram_crossing` is crossing kind `rail`, reported in `walk(...).crossings` and mapped to the `rail` situation (3.5). Slip lanes, busway crossings, roads with no footpath and shared paths are still not found from the graph.
- **Slip lanes and shared paths, v86:** two edge-code bits (`EDGE_LINK`, `EDGE_SHARED`, no format change). A mapped or unmarked crossing that meets a link road is `slip` in `walk(...).crossings` / `.implicitCrossings`; `walk(...).sharedPaths` lists stretches on footpaths and cycleways shared with cyclists. Busway crossings and roads with no footpath are still not found.
- **Busway crossings and no-footpath roads, v87:** a footpath node shared with a busway way (from `scripts/fetch-busways.sh`) is crossing kind `busway`; a road whose own tags say it has no sidewalk gives `walk(...).noFootpath` stretches (explicit tags only). Unmarked busway crossings are not found.
- **Not built:** speed limit, one-way, surface (section 5), station exit names from the graph, a screen using any of this. The `PathFeature` and `CrossingSituation` types are the shape it must produce. Spoken delivery, ducking and haptics are native-app work (`docs/ios-native-swiftui.md`).

1. Path snapping and progress (pure, tested).
2. Manoeuvre builder and instruction templates (pure, tested).
3. Crossing detection from graph features (pure, tested); the iOS audio steps are built with the native app (`docs/ios-native-swiftui.md`).

## 5. Data needed from the walking graph

- Keep per node: crossing kind (signals, zebra, marked, uncontrolled, unmarked), traffic signals present, kerb or tactile tags if present. **Crossing kind built in v76**; the rest not.
- Keep per way: road class, name, speed limit, one-way, surface, steps, `bridge`/`tunnel`. **Road class and `bridge`/`tunnel` built in v78** and **name in v80** (per edge), **the road beside an unnamed footpath in v81**; speed limit, one-way and surface not.
- Landmark source: OSM POIs near the path (stations, big buildings, parks). **Station entrances on a footpath kept from v82**; the rest need a second download (Q34). Need a small on-device index; size to measure. The v43 graph was built for timing and drawing; adding these needs a rebuild and the file will grow.
- Open question: how many landmarks are useful before the instructions become noisy. Settle by trying real routes.

## 6. The session and the web screen (v88)

`stepWalkGuide(guide, state, fix)` in `packages/app-core/src/walkGuidance.ts` is the one place the pieces meet. One routed walk in, position fixes in, a `GuideView` out. It has no clock, GPS or audio, so a walk can be replayed from a list of fixes (the tests do).

Rules:
- **Progress** is the nearest point on the walk. The screen shows the next instruction (early, prepare or now, by distance), the metres to it, metres left and a bar. Far from the next turn it shows the "early" wording with the time; for the arrival it shows "Your destination is 300 m ahead", not "just ahead".
- **Cues** are said once each (early, prepare, now, per turn) by `nextAnnouncement`. A crossing prompt wins over a turn cue if both are due; both are never said in one fix.
- **Poor position (accuracy over 60 m or unknown):** the status is "Weak position", the screen says directions are not accurate enough, no turn cue is spoken, and crossing prompts still fire, early (the 3.5 rule). Never "off route" on a poor position.
- **Off the walk:** more than 50 m from the path with a good position for two fixes in a row. One stray fix is ignored. The screen says so, gives no turn cue and no crossing prompt (the walk is not being followed), and recovers on the first fix back on the path. After 10 seconds off the path (v89) it also offers "Find a way back": a new walk from where the traveller is to the same destination (`rerouteWalk`), guided from scratch once chosen. A weak position never starts the clock, a good fix on the path restarts it, and nothing switches by itself.
- **Stale position:** no fix for 30 seconds adds a note, and crossing prompts treat it like poor accuracy.
- **Arrival:** within 15 m of the end (or the position error, up to 40 m) and near the path. "You have arrived." is said once and the session stays arrived.

The web panel `WalkGuidancePanel` guides one walking leg (60 m or more) of the selected journey, routed with the on-device walking graph. It speaks cues with the browser's speech synthesis when the traveller turns "Speak directions" on, and vibrates for a haptic prompt. A slider, a sideways offset and an accuracy choice make up a test position (`testFix`, v91), with buttons to send it again 4 or 10 seconds later, so going off the walk and a weak position can be tried from the desk. When a walk is finished and the journey has another walking leg of 60 m or more (`nextGuidableWalk`, v90), a "Next walk" button offers it; it starts only when pressed. The position stays in the page. Not built: chimes (no sound asset), background audio and the lock screen (iPhone), starting the next leg on its own when a ride ends, and re-planning the whole journey when the walk cannot be rejoined.

## 7. The iPhone screen (v93)

The engine bridge (`packages/bridge`) now exposes the same session the web panel uses, so the iPhone gets walking directions with no second copy of the logic.

- `loadWalkGraph(bytes)` decodes `walkgraph.bin` once (no timetable needed). `info` then says `walkGraph: true`.
- `call` methods: `walkGuidable {index}` (the walking legs of a journey of the latest plan that are 60 m or more), `walkGuideStart {from, to, preset?, speedMps?}`, `walkGuideStep {lat, lon, accuracyM?, tSec | nowMs}` (returns the `GuideView` of section 6), `walkGuideReroute {lat, lon}` (the "find a way back" button), `walkGuideStop`. The bridge keeps the guide and its state; Swift keeps nothing of its own.
- `apps/ios/TransitPlanner/WalkGuideScreen.swift`: the headline instruction, metres to it, a progress bar, metres left, a "Find a way back" button when the engine offers one, a speak toggle (the engine decides what is said; Swift speaks it with `AVSpeechSynthesizer`, en-AU) and haptics for crossing prompts, a crossing-prompt preset (standard, quiet, cautious), and a "Test without walking" slider that moves a made-up position along the walk. `JourneyView` lists each guidable walking leg as a link. Without `walkgraph.bin` in the app, nothing is listed and the app plans as before.
- `apps/ios/scripts/prep.sh` copies `data/walkgraph.bin` into the app if it exists.
- **v94 adds:** `walkGuideNext {index, afterLegIndex}` (the next walk to offer, never started by itself; the screen shows a "Next walk" button on arrival) and `walkGuideTestStep {fraction, offsetM?, accuracyM?, tSec}` (a made-up position placed by the engine's `testFix`, so the sideways maths exists once; the screen has a sideways stepper and a pretend clock that moves 10 s a step). **v96 adds** the position-error stepper (1 to 200 m; over 60 m shows the weak-position behaviour) and ducking: `WalkSpeaker.setDuck` sets an `AVAudioSession` with `.duckOthers` while the engine's `duck` is true, and gives the audio back after. Nothing is now missing on the iPhone against the web panel. Not compiled, and ducking is unheard: needs music playing on the phone to check.
- **Verified:** the bridge methods, in Node and in a bare JavaScript context like JavaScriptCore, on the synthetic L-shaped map. **Not verified:** all the Swift (no compiler here), and any real `walkgraph.bin`.
