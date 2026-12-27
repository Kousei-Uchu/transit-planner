# Open questions and decisions (register)

Collected 8 December 2026 (v51; updated v52 with the owner's answers to Q1 to Q5) from `STATUS.md` section 6, `docs/architecture-plan.md` section 12, and the feature specs. One place, numbered, so nothing is asked twice and nothing is lost. Answers are recorded in `docs/instructions-log.md` in the owner's words, then moved to "Answered" below.

Status words: **Asked** (put to the owner, waiting), **Queued** (not yet asked), **Proposed** (the assistant's suggestion is written in a spec and waits for a yes or no), **Needs the owner's machine** (a check, not a decision).

## Answered (kept for the record)

| Question | Answer | Where recorded |
|---|---|---|
| Oldest iPhone to support | iPhone 11 | instructions log, "Decisions given earlier" |
| Will the app be public | Private for now, maybe public later | same |
| Offline scope | Ideal but not important | same |
| Trains first for vehicle features; vehicles only, notes also on stops and routes | Yes | `docs/vehicle-features.md` section 9 |
| Manual set entry; fleet reference sources; order Sydney Trains, then Metro, then intercity | Yes, as a fallback only; fan wikis plus TfNSW pages; yes | same |
| Trip sharing link styles | Both, switchable; the domain is a setting, not decided | `docs/trip-sharing.md` section 9 |
| Where trip sharing sits in the order | Not a priority; wait until much later | `STATUS.md`, instructions log |
| Road and cycling, boating, rideshares, flights, music | Written down, not built now | `docs/roadmap.md` |
| Order of the later work (Q1) | M8, then the iPhone app, then M7, then M6; M6 deferred to way later, an "extras" feature (no plan to go public for a while) | instructions log, 8 December, answers to Q1 to Q5 |
| Public or private data repository (Q3) | Private, data-only; the way in must not be a GitHub PAT (a custom token is fine; a PAT only if there is no other way); limited strictly to that data. How: Q26 | same |
| Data repository (Q3, Q26) | A public, data-only repository (owner: "just do a public repo i guess"); the nightly workflow publishes into it (X6); attribution kept with the data | instructions log, 8 December, fifth round |
| Scope clarified (Q27 a) | The app supports all modes of public transport (owner: "It should support ALL modes of public transport"), including regional trains, coaches and, as the assistant reads it, regional buses | same |
| Fares for regional trains and coaches (Q27 b) | C for now: no fare estimated, with a link to the NSW TrainLink booking page (the assistant's choice, as the owner left it open); real NSW TrainLink fare rules (B) later as an "extras" feature (X7) | instructions log, 8 December, sixth round |
| The v35 order for items 1 to 4 (Q24) | Confirmed ("Sure I guess, I don't really mind too much.") | same |
| Walking time and the OpenStreetMap graph (Q22) | A, widened: planning keeps our own formula as the base, and OpenStreetMap features (crossings, real path shape, steps, gradients and so on) are used to make it more accurate and aware of the situation (work item X8). Owner: "using OSM to boost the accuracy and situational awareness of our own formulas" | instructions log, 8 December, seventh round; `docs/walking-graph.md` |
| Learner and Provisional drivers in the driving mode (Q8) | The mode is available to them. A legal disclaimer says the driver must not use the app on L or P, only a passenger, and that the app and its maintainers accept no responsibility or liability for improper use. Speed and other limits are applied as they would be for any driver | same; `docs/road-navigation.md` section 4 |
| Boating (Q9) | Powerboat first, with the boat entered by the user (vehicle type, motor power and so on); sailing later as an "extras" feature (X9) | same; `docs/marine-navigation.md` |
| Road traffic prediction (Q10) | Proposed default accepted (posted speeds, then learning from own trips, every ETA says its basis), and use TfNSW Open Data where it helps; see the check in `docs/road-navigation.md` section 5 | same |
| Parking (Q11) | Deep links only for now; TfNSW Park&Ride occupancy and information wanted (owner: "I do want park & ride occupancy and info") | same; `docs/road-navigation.md` section 7 |
| Rideshares and flights (Q12) | Fine as proposed: both stay last and "maybe"; rideshare as a deep link if ever built | same |
| Music (Q13) | Fine as proposed: fit the queue to the trip length, with songs or playlists tagged "high energy" by hand; owner has Spotify Premium | same; `docs/music-sync.md` |
| Order of the data work (Q28) | X4 sits with X2 and X3; X5 and X6 deferred until all navigation modes are done (owner, 14 December; replaces "good enough for me" for those two) | same |
| Modes in the first release (Q6) | All TfNSW modes in Greater Sydney, plus regional trains and coaches from day one. The iPhone 11 is only the lowest supported device (main device: iPhone 14 Pro); if resources are a real problem, handle them dynamically against what the device has | instructions log, 8 December, fourth round; `docs/ios-native-swiftui.md` section 8 |
| Deploying the function (Q7) | Not yet: the app only runs on the dev machine and the phone while being developed | same |
| Live data (Q4) | Option D: support both a user-supplied TfNSW key and the shared small function, switchable in Settings, starting with the user's own key on the iPhone | instructions log, 8 December, third round; `docs/ios-native-swiftui.md` section 7.2 |
| SwiftUI route (Q2) | Approved ("go for that suggestion"): SwiftUI on the existing TypeScript engine now (option A), no Swift port yet, measure on the iPhone 11, decide any port later with numbers; the React Native app kept as a reference, not resumed | instructions log, 8 December, second round; `docs/ios-native-swiftui.md` section 6.3 |
| Crossing safety defaults (Q5) | Signalled crossings count by default and can be toggled off; the assistant's own logic decides which other walking situations need listening; the transparency step is not needed; what it says, whether it says anything and how it behaves must be easy to configure; the whole feature can be disabled | same; `docs/walking-guidance.md` sections 3.1 to 3.6 |
| Multi-stop order (Q29) | As typed by default, with a "best order" switch that shows the time saved; each stop can have a stay time and an arrive-by time | instructions log, 8 December, eighth round; `docs/multi-stop.md` |
| OR-Tools for multi-stop (Q30) | Dropped ("whatever you suggest") | same |
| Trip sharing proposals (Q23) and link settings (Q14, Q15) | Q23 accepted ("sure"); the link domain is set in `.env`; the default link style is `preview` | same; `docs/trip-sharing.md` section 9 |

## Open

### Direction and order (they decide what is built next)

| ID | Question | Status | Documents |
|---|---|---|---|
| Q1 | Order of the later work after M5c | **Answered 8 December** (see Answered): M8, iPhone app, M7, M6 deferred way later | `docs/roadmap.md` |
| Q2 | SwiftUI route, the Swift port of the engine and the React Native app | **Answered 8 December** (see Answered) | `docs/ios-native-swiftui.md` section 6 |
| Q3 | Should the data repository be public? | **Answered 8 December: public, data-only** (see Answered) | `docs/ios-native-swiftui.md` section 7.1 |
| Q4 | Live data: how does the phone get live trains and delays? | **Answered 8 December: option D** (see Answered) | `docs/ios-native-swiftui.md` section 7.2 |
| Q5 | Crossing safety: which crossings count, and is the feature wanted without headphone transparency control? | **Answered 8 December** (see Answered); the assistant's situation list is proposed | `docs/walking-guidance.md` sections 3.1 to 3.6 |
| Q26 | How the phone gets the data when it should refresh itself | **Answered 8 December:** from the public data-only repository, no token (see Answered) | `docs/ios-native-swiftui.md` section 7.1 |

### Product scope and policy

| ID | Question | Status | Documents |
|---|---|---|---|
| Q6 | Which modes in the first release? | **Answered 8 December** (see Answered) | `docs/ios-native-swiftui.md` section 8 |
| Q7 | Where to deploy the proxy (Vercel project and key) | **Answered 8 December: not yet** (see Answered) | `docs/live-delays.md` |
| Q27 | Fares for regional trains and coaches | **Answered 8 December:** C for now, B later as an "extras" feature (see Answered) | `docs/ios-native-swiftui.md` section 8.1 |

### Trip sharing (M5b, deferred, so not urgent)

| ID | Question | Status |
|---|---|---|
| Q14 | Domain for links (setting, never written into code) | **Answered 8 December (v65): "this is set in .env".** The domain is read from the environment, as already specified. Nothing to write into code |
| Q15 | Default link style: `preview` (proposed) or `private` | **Answered 8 December (v65): `preview`** (owner: "yeah ig") |
| Q16 | Level 2 store: Upstash through the Marketplace, or the community-reports database | **Owner had no preference ("no clue"); the assistant's choice: Upstash through the Vercel Marketplace.** Reason: M6 is deferred way later, so sharing should not wait on it. Free-tier limits not checked; confirm when sharing is built |
| Q17 | Name shown: typed each time (proposed) or remembered | **Owner did not follow the question ("huh"); the proposal stands: typed each time.** Simplest, and nothing about the sharer is stored. Say so if you would rather it were remembered |
| Q18 | Expiry margin after the last arrival (proposed 30 minutes) | Not answered ("idk"); the proposed 30 minutes stands |
| Q19 | iMessage extension wanted at all | Queued (not answered, no proposal; trip sharing is deferred) |
| Q20 | Level 2 position exact (proposed, with an "approximate, about 200 m" switch) or approximate | Not answered ("idk"); the proposal stands |
| Q21 | Arrival notification: out of scope until push notifications exist | Queued (not answered) |

### Proposed decisions waiting for a yes or no

| ID | Proposal | Documents |
|---|---|---|
| Q23 | Trip sharing: two levels with Level 1 first, no accounts, sharer-initiated only, the web page as the main receiver, Level 1 wording never claims "arrived" | **Accepted 8 December (v65): "sure".** `docs/trip-sharing.md` section 9. Trip sharing is still deferred, so nothing is built |

### Multi-stop planning (M8)

| ID | Question | Status | Documents |
|---|---|---|---|
| Q29 | Default order for a multi-stop trip: as typed (`fixed`) or best order (`free`)? | **Answered 8 December (v65): as typed.** Owner: "the goal is to say that the user needs to go to X place by X time, then get to Y asap after spending X minutes at X, so on and so forth." Fixed by default, with a "best order" switch that shows the time saved. Each stop has a stay time and an arrive-by time, which is what that sentence needs. Built in the web screen (v65) | `docs/multi-stop.md` sections 2, 4 and 7 |
| Q30 | The architecture plan mentioned OR-Tools for large multi-stop cases. Drop it? | **Answered 8 December (v65): "whatever you suggest", so dropped.** No backend, and the on-device heuristic covers up to 25 stops | `docs/multi-stop.md` section 4 |
| Q31 | How many stops get the exact (slow) method on a phone? | **Owner did not follow the question ("huh"); the proposal stands.** The exact method is limited to 4 stops (`EXACT_UP_TO_DEFAULT`) until it has been timed on the iPhone 11, then the limit is set so a plan takes under about 2 seconds. Sandbox, real data (v63): 4 stops 1.8 s, 5 stops 5.8 s, 6 stops 14.7 s | `docs/multi-stop.md` section 6 |

### iPhone app

| ID | Question | Status | Documents |
|---|---|---|---|
| Q32 | Install XcodeGen (free, `brew install xcodegen`) on the Mac, so the Xcode project is generated from `apps/ios/project.yml` rather than kept as a hand-edited project file? | Not answered ("idk"); the proposal stands: **yes**. The alternative is a committed `.xcodeproj`, which is hard to review and to edit without Xcode | `docs/ios-native-swiftui.md` section 5.3 |
| Q33 | The words iOS shows when "Follow this journey" first asks for your position. | Proposed default (v73): **"Your position is used on this iPhone to follow your journey. It is not sent anywhere."** True as built: the position goes only to the engine inside the app. Location is asked for only while the follow screen is open ("when in use"), never in the background | `apps/ios/project.yml`, `docs/navigation.md` |
| Q34 | A second, separate OpenStreetMap download on your machine for walking landmarks (buildings, parks, venues). The current tiles hold only the nodes of walkable ways, so v82 can only use station entrances that sit on a footpath. | Answered "defaults" (v83), so built: **yes, a separate landmark download** into `data/osm-landmarks/` so the walking tiles you have are not fetched again, limited to things a walker sees without looking: every station entrance (also the free-standing ones), named parks, and named public buildings (town halls, libraries, churches, museums, stadiums, shopping centres). No shops or cafés: too many, and they change. Expect another 10 to 40 minutes of download and a bigger `walkgraph.bin` (to be measured). Nothing is written until you answer | `docs/walking-guidance.md` section 5, `scripts/fetch-osm.sh` |
| Q36 | Where does the iPhone keep the vehicle notes, and how do they reach another device? (`docs/vehicle-features.md` 4.4 left this to "when the phone app is built".) | Proposed default (v108): **a JSON file in the app's own storage on the iPhone, never sent anywhere, moved to another device by the same Export and Import of one file the web app has (Settings, Vehicle notes). No sync.** | open; "defaults" is a valid answer |
| Q35 | Where should the walks to train the population walking model come from? The app's personal log keeps only one number per walk (how far it was off), no places, so it cannot be used to train a model (v97). | Proposed default (v97): **nothing is collected yet.** The trainer is built and tested on made-up walks. When you want a real model, the least-privacy-cost route is an opt-in "Export my walks" file that holds start, end and time for walks you choose, which you send me; no server. Other routes (public data, contributions from other people) need a hosted service and wait with M6. | open; "defaults" is a valid answer |

### Needs the owner's machine (checks, not decisions)

All of these are in `scripts/pending-tests.sh` or its checklist: browser checks for the map, live delays, alerts, alternatives, fares, vehicles, notes, walking paths and the navigation screen; the fare spot-checks in `docs/opal-fares.md` ("Things to confirm"); the `check-alerts` missing stop ids; whether the car number list's licence is what the owner says (no LICENSE file exists, `docs/vehicle-features.md` section 9); the Vercel deploy and deploy hook; and the navigation thresholds against real trips (`docs/navigation.md`).

### Settled by trying, not by asking

How many landmarks are useful before walking instructions become noisy (`docs/walking-guidance.md` section 5).

### Settled: saved trips (M15)

Owner, 9 December: "Defaults? IDC. Do whatever. Just keep going". Taken as accepting the proposed defaults: M15 sits in Tier 2 after M7, and saved trips do not sync between the iPhone and the web (so no backend). Either can be changed later.
