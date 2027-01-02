# Instructions and decisions log

Standing instructions from the project owner, kept here so they travel with the code. Newest last. Quotes are verbatim.

**How verbatim this file is (checked 8 December 2026).** Text in `>` blockquotes is the owner's own wording as it was recorded when each session wrote it; from 7 December (late) onward it is copied character for character, including typographic quotes and typing slips. Some older entries were written as summaries of what the owner said (for example the vehicle features request in the sixth session, the trip sharing request in the eighth follow-up, and the priority-order request in the tenth follow-up); the owner's original wording of those is not in the files, so it is not reproduced here. If you want those on record, paste the original messages and they will be added under their dates. The roadmap (`docs/roadmap.md`) quotes only wording that appears in this file.

## Decisions given earlier (from the project conversation)

- Oldest iPhone to support: **iPhone 11**.
- Public later? **Private for now, maybe public later.**
- Offline: **ideal but not important.**
- Walking router: public foot router (routing.openstreetmap.de), fetched only for the journey being viewed, with a straight-line fallback; an on-device walking graph may replace it later (privacy and offline).

## 6 December 2026: M2 sidelined, M3 next, testing batched

> Sideline the rest of m2, continue to m3. Can't test right now, so ignore all testing steps and batch them all into one command for me to run when I'm ready. Additionally, please ensure all of the docs are in the zip, including this instruction, alongside a .sh script containing the pending tests.

How this has been applied (v23):

- **M2 is sidelined.** The iPhone app first cut stays as it is. No more M2 work (bundle id, development build, memory or threading fixes) until the owner runs it on a device and reports.
- **M3 (live delays) was built**, see `docs/live-delays.md`.
- **Testing steps that need the owner's key, browser, phone or deployed proxy are not run by the assistant.** They are collected in `scripts/pending-tests.sh` (run with `npm run pending-tests`, or `bash scripts/pending-tests.sh`). Checks the assistant can run without any of those (unit tests, typecheck, builds, an offline proxy smoke test) were still run while writing the code, and are part of the script too.
- **All docs are in the zip:** `README.md`, `STATUS.md`, and everything in `docs/` (this file included).
- Standing rule going forward: whenever a step needs the owner's machine, key or phone, add it to `scripts/pending-tests.sh` (or its manual checklist) instead of asking the owner to run it separately.

## 7 December 2026: continue

> continue where this left off.

Picked up M3 from the point where the endpoint research had just started (the previous conversation ended mid-task). The package is v23.

## 7 December 2026: account and plan facts

- No paid Vercel account (free Hobby plan). The proxy is designed to fit within it.
- The original project specification was not available to the assistant in the M3 session (only the architecture plan and STATUS). If it exists, add it as `docs/project-specification.md`.

## 7 December 2026: continue (second session, v23.1 to v24)

> continue.

Picked up the first of the agreed next steps in STATUS.md (re-plan around live delays and cancellations). That order was proposed by the assistant and had not been confirmed by the owner, so say if you want a different order. Built as v24; see `docs/live-delays.md`, "Re-planning".

- The iPhone app was not touched (M2 is still sidelined). The new engine and realtime fields are optional, so it keeps compiling.
- New pending checks are in `scripts/pending-tests.sh` (a synthetic bench step and a manual checklist for the alternatives button, including the key-free `?simulateCancel` route).

## 7 December 2026: continue (third session, v24 to v25)

> continue with the next segment of work.

Picked up the next item in STATUS.md's agreed order: service alerts, the last open piece of M3. Built as v25; see `docs/service-alerts.md`. The agreed order was proposed by the assistant and not yet confirmed by the owner, so say if you want a different one. The next item in that order is overnight and previous-day trips.

- Standing rule applied again: everything that needs the owner's key, browser, phone or deployed proxy went into `scripts/pending-tests.sh` (new steps: alerts bundle smoke, dev proxy serving both endpoints, `check-alerts`, local proxy with real alerts, deployed alerts endpoint, and a manual checklist for the alerts UI including the key-free `?simulateAlert`).
- Design choice to confirm: the alerts request carries no parameters (the app matches on the device), which is better for privacy than the delays request but means a larger response. Alerts are information only; they do not trigger **Find alternatives**.
- The iPhone app was not touched (M2 is still sidelined).

## 7 December 2026: continue (fourth session, v25 to v26)

> Continue with the next portion of work. / Continue.

Picked up the next item in STATUS.md's agreed order: overnight and previous-day trips. Built as v26; see `docs/overnight-trips.md`. The order was proposed by the assistant and not yet confirmed by the owner, so say if you want a different one. The next item is M4 (Opal fare estimates).

- Standing rule applied again: the checks that need real data went into `scripts/pending-tests.sh` (the late-night manual check and the new `bench-real` night lines).
- The iPhone app was not touched (M2 is still sidelined).

## 7 December 2026: continue (fifth session, v26 to v27)

> replicate and then continue the unfinished work (project zip v26 plus the previous conversation's last messages).

Unpacked v26, installed and confirmed the baseline (176 tests, typecheck clean). The previous conversation had only reached
the research step of M4 (searches and two fetches, nothing written), so the sources were read again and M4 was built as v27;
see `docs/opal-fares.md`. The agreed order was proposed by the assistant and not yet confirmed by the owner.

- Fares are on the web app only (a "Fare type" selector and a fare in each journey card). The iPhone app was not touched (M2 is still sidelined).
- Standing rule applied again: checks that need real data went into `scripts/pending-tests.sh` (`check-fares` step and a fare checklist for the web app).
- Design choices to confirm: the fare is shown as an estimate with a range when the distance is near a band edge; the
  prices assume the 2025 table stays in force until July 2027 (not published in the sources read); Friday is treated as off-peak all day, as the business rules say.

Same day, follow-up: the owner asked why the TfNSW API is not used for fares (its Opal fare component was withdrawn on 16 October
2023, and it never carried distance bands) and supplied the Opal distance workbook. It is now built in (rail track distances,
airport fees; prices checked against its 29 June 2026 sheet). The owner could not run `check-fares` yet and did not know how to
check Friday, so Friday was settled from transportnsw.info and the NSW Government release of 15 September 2023 (off-peak all day
since 16 October 2023).

Same day, after the owner's first `check-fares` run on the real timetable: all 659 rail and metro stops matched the Opal distance table.
The sample fares exposed a bug (train-to-train changes at one station were priced as the higher of two legs instead of one trip over
the end-to-end distance); fixed with `mergeTrainChanges` and tests. Open question left in `docs/opal-fares.md`: Metro to train changes.

## 7 December 2026: continue (sixth session, v27 to v28)

> replicate and continue the unfinished work (project zip v27_1 plus the previous conversation's last messages).

The previous conversation had received two instructions and not finished them: do the next steps (weekly cap and reward, Stockton and Manly
ferry rules), and add to the spec that the owner wants live vehicle positions, vehicle data, occupancy, vehicle information (for
trains the car types in order, quiet space, toilet and luggage locations) and notes on individual vehicles, carriages, sets and models.
That conversation had only created tasks, a memory note and two searches. Unpacked v27_1 (it already holds the train-change fix, 226 tests)
and built both parts as v28.

- Weekly cap built. **The weekly reward was not built: it was removed on 16 October 2023** (IPART fact sheet; Friday off-peak replaced it),
  so the earlier list of things "left out" was wrong and has been corrected.
- Stockton is priced as a bus and Manly gets its 130-minute journey, both from the business rules. Stockton and Manly are detected by
  position, route name and stop name, because GTFS has no marker for them; `check-fares` prints the classification of every ferry pattern.
- The open Metro-to-train question is answered from transportnsw.info (no tap, single fare) and built that way. This rests on one web page and is
  the first thing to check against a real trip.
- Vehicle features are a specification (`docs/vehicle-features.md`, milestone M5a), not code, as asked ("add to the spec"). What the feeds really
  carry is only partly known, so the first step is a `check-vehicles` script.
- Standing rule applied: checks that need real data are in `scripts/pending-tests.sh`.

Same day, follow-up: the owner decided the vehicle spec's open scope question: trains first; vehicle features (positions, occupancy, layout)
apply to vehicles only, and notes can also attach to stops and routes as separate scopes. Spec updated (`docs/vehicle-features.md`, sections 3.5, 6, 9).

Same day, second follow-up: the owner said the feed almost always names the set (so the typed set entry is a fallback only) and named the fleet
sources: fan wikis and the transportnsw.info train fleet and facilities pages. Spec updated; the index page was read (links only).
The previous reply rebuilt the zip but did not hand it over; v28 is now presented again.

Same day, third follow-up ("do that yeah. and yes."): read the TfNSW fleet subpages and start the first entries; and Sydney Trains sets
first, then Metro, then intercity. v29 adds `packages/vehicles` (Waratah A and Series 2, Millennium, Tangara, K-set), 14 tests, typecheck wired in.
Finding: the TfNSW pages carry no car order, toilet, quiet or luggage data; recorded as unknown, not false. The one car order recorded
(Waratah A) is Wikipedia only and marked so. The previous session ended while reading these pages; this session redid the reads.

Same day, fourth follow-up ("go for the rest of the trains. perhaps use github.com/SamLeatherdale/sydneytrainscarlookup"): v30 adds the intercity
sets (Oscar, Hunter, V-set, Endeavour, Mariyung), Sydney Metro, per-car facilities where a page states them, and car number blocks from the
suggested repository. The GitHub page itself refused automated fetching (robots), so the repository was cloned with git instead. It has no licence
file: used as cited facts only, with V-set and Mariyung blocks left out because they do not reconcile. Regional trains (XPT, Xplorer) were not
done. 264 tests (13 new).

Same day, fifth follow-up (the owner answered the two questions: the car number list's author "licensed the project as that one license that
basically has no restriction, cause it's public data", and "yeah sure" to starting `check-vehicles`): v31 records the licence statement (unconfirmed
which licence, no LICENSE file in the repository) and builds `check-vehicles` (`apps/proxy/scripts/check-vehicles.ts`, schema-less reader
`apps/proxy/src/wire.ts`, survey `apps/proxy/src/vehicle-survey.ts`). It reports the 1007 extension fields as raw numbers rather than assuming
inner field numbers. 13 new tests (277). Added to `scripts/pending-tests.sh` with a checklist item. Not run against a real feed.

Same day, sixth follow-up (the owner ran `npm run check-vehicles` with a key and pasted the output, no other instruction): v31.1 records the findings
(`docs/vehicle-features.md` section 10), fixes the survey's handling of zero timestamps (one test added), and changes the plan: facilities come from
the fleet reference, the class comes from the descriptor, set numbers are typed for Sydney Trains. No new feature was built, and no field numbers
or set type letters were added to the code from the observations, because they are not confirmed.

Same day, seventh follow-up (the owner attached TfNSW's 1007 proto, said the toilet, quiet and luggage data should be pulled from the GitHub project, and,
mid-task, asked for a `--no-phone` flag on the pending tests script): v32 confirms the field numbers against the proto, builds `/api/vehicles`, maps
the set type letters from the GitHub list plus the live feed, and adds `--no-phone` (skips the iPhone checklist; the iPhone app install and typecheck still
run, use `SKIP_MOBILE=1` for them; combines with `--quick`). The GitHub project was checked for toilet, quiet and luggage data: it has none beyond car
type names, so nothing was pulled from it (see `docs/vehicle-features.md` section 11).

Same day, eighth follow-up (the owner ran the full real-data test and sent the logs, then asked for three things): v33 (1) fixes rail stop name matching
(62 of 676 stops matched the Opal table, now 670 of 676; the owner applied the one-line change and sent the re-run), (2) adds **trip sharing** to the spec as
`docs/trip-sharing.md` (milestone M5b), as asked ("add to the spec"): a Level 1 journey link that needs no new storage and a Level 2 opt-in live
location, delivered by a Messages link preview, the web, or the app, and (3) adds `scripts/zip.sh`, which zips the project for sending. Specification only for
sharing: no code. The alert stop id gap found in the same run is recorded in `STATUS.md` and left for the owner to approve.

Same day, ninth follow-up (the owner applied v33 cleanly and answered the open items: "go for 1" and, for trip sharing, "domain unconfirmed, options for both,
and togglable"): v34 (1) fixes **alert stop matching**: the compiler keeps `parent_station`, the binary pack stores it (backward compatible), legs carry
`parentStopId`, and the matcher accepts the platform or the station id (tests added; the timetable must be recompiled), and (2) records the sharing decisions in
`docs/trip-sharing.md`: both link styles (path with a Messages preview, fragment kept private) with a per-share switch and a build default, and the domain as one
setting (`VITE_SHARE_BASE_URL`) that is never hard-coded. No sharing code yet.

Same day, tenth follow-up (the owner sent the v34 real-data results): v35 stops `check-live` failing on the regional feeds (they are outside the Greater Sydney crop;
under 80 percent warns, under 50 fails), makes `check-alerts` list the stop ids it cannot find, and rewrites the plan in `STATUS.md` in priority order. The owner
said trip sharing is not a priority and should wait until much later, so it is last in the plan.

Same day, eleventh follow-up: v36 adds matched/unmatched detail to `check-live` (cancelled count, service dates, closest timetable id) to explain the Sydney Trains and CBD light rail match gaps, and the owner asked for STATUS.md and all files to be in step on their machine, so the full project is sent as one zip.

Same day, twelfth follow-up: v37 adds a diagnostic to `check-live` (how many unmatched live trips have exactly one timetable trip under a looser id key) so a fallback match can be judged from data. No matching rule was changed.

Same day, thirteenth follow-up (v37 results sent back): v38 adds the CBD light rail id alias in the proxy (92 of 92 unmatched live trips had exactly one timetable twin) and leaves Sydney Trains matching unchanged (157 of 181 unmatched have no timetable trip under any looser key).

Same day, fourteenth follow-up (the owner sent the v38 zip and a context export from the earlier conversation, then said "recreate and continue the unfinished work"):
the earlier conversation had started M5a but its files were not in the v38 zip, so v39 recovers `notes.ts` and `vehicleView.ts` (and their tests) from the export, checks them
(all 336 tests and the typecheck passed), and builds the web side: IndexedDB notes store, vehicle panel with carriage boxes and notes, notes search, export and import,
vehicle dots on the map and the notes count on the journey card. Nothing was run in a browser.

Same day, fifteenth follow-up (the owner ran v39 and reported that route lines were straight until the timetable was recompiled with shapes, then that routes to Katoomba fail and carriage detection runs poorly): v40 widens the compiler's default crop west to 150.2 E so the Blue Mountains line to Mount Victoria is kept (needs a recompile), and sorts carriages by position in the vehicle panel. The Waratah A car order was re-checked against two fan and wiki sources; nothing could be checked against the live feed.

Same day, sixteenth follow-up (the owner sent the v40 zip, the v38 export and an export of the previous attempt, and again said "replicate and continue the unfinished work"): v41 rebuilds the data browser page the previous attempt had only partly built. The data layer was recovered from the v38 export, the previous attempt's recorded files and edits were replayed onto v40, the missing route, trip and shell pieces were included, and the typecheck, 370 tests and the web build pass. Nothing was run in a browser.

Same day, seventeenth follow-up (the owner ran v41, saw "Live vehicle data is not set up", and asked why a separate proxy is needed and whether it could run as a server-side component; then said yes to running it inside the dev server and asked to browse vehicle data in the data browser): v42 explains the proxy (the key must stay on a server and the app is static), runs it inside `npm run web`, adds an `all=1` vehicles endpoint, and adds Vehicles list and vehicle pages to the data browser. It also fixes `findTrip` for realtime ids that contain a colon.

Same day, eighteenth follow-up (the owner sent the v42 test results and the v42 zip, then asked for the next step in the plan): v43 fixes the iPhone typecheck errors in `JourneyScreen.tsx`, fixes airport station name matching (airport access fees were never applied to real names), and adds the nightly timetable rebuild (`scripts/build-timetable.sh`, `.github/workflows/nightly-timetable.yml`). Nothing was run on GitHub.

Same day, nineteenth follow-up ("go on"): v43 also adds the OpenStreetMap walking graph (tools, router, estimator, docs, tests) as code only: OSM servers are not reachable from the build environment, so it has not seen real data.

Same day, twentieth follow-up (the owner sent the v43 zip and a context export from the walk-graph comparison conversation, with no message; continued the
unfinished work as in earlier recoveries): v44 replays that conversation's recorded edits (on-device walk router in `app-core`, map loads it, dev server and build
serve `walkgraph.bin`) onto v43 and finishes them: the page notice says which walking source is in use, the too-winding rule matches the engine, tests added, docs and
checklist updated. Nothing was run in a browser or on the real graph.

Same day, twenty-first follow-up (the owner sent the v44 zip and wrote only "continue."): v45 does the next unfinished piece of the plan, getting the nightly timetable into the app: `scripts/fetch-timetable.sh` (`npm run fetch-timetable`), and a fix so the web build ships a timetable when only `timetable.bin` is present. Tested against a local fake release; not against GitHub.

Same day, twenty-second follow-up (v45 download worked after adding the token; owner said "next"): v46 adds the optional Vercel deploy hook step to the nightly workflow and a clearer private-repo message in `fetch-timetable.sh`.

Same day, twenty-third follow-up (owner: "next!"): v47 starts M5 with the tested decision core for live navigation (`packages/app-core/src/navigation.ts`, `docs/navigation.md`). No UI or GPS yet.

Same day, twenty-fourth follow-up (owner: "next"): v48 adds the web navigation screen on top of the v47 tracker (location, wake lock, re-plan choice, desk test mode) and the tested `serviceClockSec` helper.

## 7 December 2026 (late): navigation feature requests, spec first

> Feature idea, when navigating a walking segment, if the user must make an uncontrolled road crossing, duck audio and set listening mode to transparency to make sure the user can listen out for oncoming cars. Keep goin. But don’t forget progress indication and turn by turn guidance (turn left, turn right, etc). Turn by turn guidance should not always use distances, but rather more human-designed instructions using time, long distances, landmarks, etc. for example: “Turn left at the next lights”, “take the exit after next”, “get ready to turn left very shortly”. It shouldn’t use things that require too much close observation (like “turn left onto X street” when on a major road with a high speed limit, etc). It should also ideally have lane-awareness, meaning it is aware of turning lanes, blocked lanes, so on and so forth, so it can then instruct to “enter the far left lane and prepare to exit the motorway”, however it should have some element of foresight to prevent it from telling you to enter a turning lane for a turn before the one you need. Perhaps have a HUD-type thing to show which lanes you should be in, and where each goes. Also, traffic awareness/predictions would be IMMACULATE. Oh yeah, I forgot to mention that I’d also like road and cycling navigation, but please put those on the to-do list (put into the spec doc) rather than doing road and cycling based navigation work now. Another mode I would like later is Boating (smart marine navigation, using TfNSW’s maritime data), and perhaps also RideShares, maybe even flights later. For Road based navigation, also include an option to make it navigate to a nearby parking location (find prices, ask the user to choose which one, and even show booking links), then navigate to the parking location by car, and walk the remainder of the way. And also, please note that by the end of the project, I would like the iOS app to have a native SwiftUI interface, ideally using Swift code so I can easily modify it in my most familiar UI language, while still having all of the logic and whatnot happen in the app, as to avoid needing a backend. Using GitHub Gists or repos to unify opendata requests (where possible) is allowed, but I shouldn’t need to deploy a server via Render or similar, perhaps a Vercel or GitHub pages serverless environment on free plans *at a push*, but ideally none at all. Oh and also, driving navigation should be able to factor in license types (Learner’s, Red P’s, Green P’s, Full, International, etc) and their limitations, as well as driving preferences (avoiding certain features like motorways, roundabouts with over X exits, multi-lane roundabouts, uncontrolled roundabouts, gravel roads, complicated intersections/roads, toll roads, busy uncontrolled intersections, other user-defined features, user-specified roads, school zones, etc). Another feature that’d be cool (AS A VERY LAST IMPLEMENTATION AND LOW PRIORITY FEATURE) is a Spotify integration to time your music to your trip, taking into account your taste and preferences, then timing your music to your journey, perhaps even optionally doing a best-effort speed/intensity sync where it makes the faster and higher energy songs for fast roads (timing those songs you just wanna scream your lungs out to, so they happen on the motorway or a road with a high speed limit).
>
> Add allat to the spec FIRST, then return a zip. ONLY WHEN THAT HAS BEEN DONE may you continue working on whatever is next.

The conversation that received this message researched the facts and then ended before any spec file was written, so none of it was in the v48 zip.

## 8 December 2026: continue, plus a marine navigation note

> continue this. also an additional note:
>
> Another idea, what if we used a situationally-aware smoothed A* with live recalculation for maritime navigation?

How this has been applied (v49): the whole of the 7 December request, and the marine note, are now in the spec, as asked, **before** any other work, and the zip is returned before the next build step.

- `docs/walking-guidance.md`: progress indication, human-style instructions, crossing safety (audio ducking, spoken prompt, haptic, headphone mode), data the walking graph must keep. Next to be built (M5).
- `docs/road-navigation.md`: road and cycling (lane awareness and HUD with the foresight rule, licence limits, traffic, avoid list, park and walk, rideshares, flights). To-do list only.
- `docs/marine-navigation.md`: boating, with the smoothed A* and live recalculation idea. To-do list only.
- `docs/ios-native-swiftui.md`: native SwiftUI end goal, the choice between a JavaScriptCore shell and a Swift port, and the no-backend rules.
- `docs/music-sync.md`: Spotify timing, last.
- Facts checked while writing are labelled in each file; facts not checked are labelled *unverified*.
- Standing pattern, from this message: new requests go into the spec first, the zip is returned, and only then does the next work start.
- v50 (same message, after the zip was returned): began the next work in the order the spec gives, `progressAlongPath` (walking guidance, step 1). Pure logic and tests only; not connected to the tracker or any screen yet.

## 8 December 2026: where the new features sit in the plan

> are all of those new features and their spec details mentioned in STATUS.md or wherever the prioritised plan and roadmaps are?

Checked. They were mentioned only as one-line pointers, not placed in the milestone lists, the priority order, the roadmap in `docs/architecture-plan.md` or the open questions. Fixed in v51 (next entry).

## 8 December 2026: review the roadmaps and plans, then ask the open questions

> lets review the roadmaps and plans and prioritised whatevers, make sure everything is split up, prioritised, listed, and documented correctly and consistently. However be sure to never change meaning/intent, and include original phrasing (verbatim what was instructed or said) in a section (i believe said section already exists somewhere within the docs, double check).
>
> Then, contonue to ask the open questions, explaining each in adequate depth.

How this was applied (v51). The section the owner remembers is this file; it exists and was checked (see the note at the top about which older entries are summaries).

- **New `docs/roadmap.md`:** every milestone with status, spec and who set its priority (owner words quoted, otherwise marked *proposed*); M5c and M9 to M14 added, M10 split into M10a to M10h, work items X1 to X3; four priority tiers keeping the v35 order of items 1 to 7; dependencies; the owner's standing rules.
- **New `docs/open-questions.md`:** one numbered register of every open question found in `STATUS.md`, `docs/architecture-plan.md` and the specs, plus the answered ones.
- **`STATUS.md`:** milestone list extended, priority block replaced by the tiered list, section 6 points to the register.
- **`docs/architecture-plan.md`:** milestones (section 10) brought level with the roadmap; open questions (section 12) marked answered where the owner answered.
- **`README.md`:** next steps replaced by a pointer (the old list was done), and three stale lines corrected.
- **Stale status lines corrected, nothing else:** `STATUS.md` section 4 (no real-data calls: the owner has run several; M5a "no code": web slice built in v39; "no web app, no iOS app": first cuts exist; MapLibre prototype: built; real GTFS-Realtime feeds: the owner has called them), `README.md` known limits (re-planning exists since v24, fares since v27, binary timetable since v17).
- **Not changed:** any instruction, any decision, any priority the owner set. Placements that are the assistant's own are marked *proposed* and are questions in the register (Q1, Q24).
- **Restored:** the 7 December (late) message above now keeps the owner's typographic apostrophes and quotes, which the first copy had replaced with straight ones.
- Next, as asked: the open questions are put to the owner one group at a time, starting with the ones that decide what is built next (Q1 to Q5).

## 8 December 2026: answers to Q1 to Q5 (first group of open questions)

Answers to the questions put on 8 December (`docs/open-questions.md`, Q1 to Q5), exactly as written:

> 1. In order: M8, iphone app, M7, M6 (deferred to way later. this is an "extras" feature, as I don't intend to go public for a while yet.)
> 2. Option B would be ideal, however I want to avoid manually doube-writing code where possible, so if there is a way we can make it *as simple as physically possible* to port it across, or better still, have it automatically port across. Perhaps delay the whole Swift port of the engine until we're closer to completion, as to be wise with token-usage and whatnot. As for the second half, I'm not entirely sure but it would be good as a reference, and keeping it stowed away once it's done with just in case I want to port across to android later. Need a little more thoughts and guidance for this set of decisions, thinking about being wise about the amount of work/tokens each would require, and being efficient with tokens and workloads where possible, as well as considering maintainability.
> 3. Let's do a private data-only repo, with some way in that ISNT a *github* PAT (custom auth-tokens are fine. If i *really must*, I *can* do a github PAT, but it is very much not ideal), and is limited strictly to that data. Perhaps bake it in, save to the user's files (or browser for the web thing, idk how to go about the web thingy), or just go for that repo idea.
> 4. Explain in a little more simple of a manner, I'm a bit lost.
> 5. signalled crossings should count by default, but can be toggled off. you can use your own logic to determine what kinds of foot-traversal conditions require the user's auditory awareness. Also, good point about the transparency mode, and yeah that equivalent is fine, but make sure it's easy to configure what it says, or if it says anything, or just how it behaves in general.

How this was applied (v52, docs only, no code changed):

- **Q1 answered.** Order after M5c: M8, the iPhone app, M7, M6. M6 is deferred to way later, an "extras" feature. `docs/roadmap.md` (milestones, tiers, owner's rules), `STATUS.md` and `docs/architecture-plan.md` section 10 updated to match.
- **Q2 not yet decided.** The owner's constraints are recorded and the owner asked for more guidance: `docs/ios-native-swiftui.md` section 6 (what the options cost, how to make a later port as mechanical as possible, a proposal marked *proposed*). The owner has not yet said yes or no to it.
- **Q3 answered in part.** Private, data-only repository, no GitHub PAT in the app, a custom token is fine, strictly limited to that data. How the phone and the web page get in is a proposal in `docs/ios-native-swiftui.md` section 7 (register Q26), waiting for a yes or no.
- **Q4 asked again in plainer words** (`docs/ios-native-swiftui.md` section 7.2), because the owner was lost.
- **Q5 answered.** `docs/walking-guidance.md`: signalled crossings now count by default and can be switched off (section 3.1); the transparency step is not needed (3.3); section 3.5 lists which walking situations ask for listening, using the assistant's own logic as the owner allowed (marked *proposed*, each one a setting); section 3.6 makes what is said, whether anything is said, and the behaviour configurable.
- Standing rules added to `docs/roadmap.md` section 5: be efficient with tokens and workload, avoid hand-writing the same code twice, no GitHub PAT in the app.

## 8 December 2026: second round on Q2 to Q5

Reply to the v52 summary, exactly as written (the numbers are the question numbers):

> 2. yeah, your suggestions seem sensible and preferable. go for that suggestion.
> 3. dont understand
> 4. is option 1 what it uses now? It's fine if the user has to supply their own token, thats not a massive deal. i might need you to explain with a little more context, and list options for me to say "oh yeah i want option X"
> 5. yeah, and also allow it to be disabled as a whole.

How this was applied (v53, docs only, no code changed):

- **Q2 answered.** The proposal in `docs/ios-native-swiftui.md` section 6.3 is approved: SwiftUI on the existing TypeScript engine (option A), no Swift port yet, measure on the iPhone 11, decide any port later with numbers; the React Native app (M2) is not resumed and is kept as a reference. Roadmap, `STATUS.md` and the architecture plan updated.
- **Q3 and Q26 asked again in plain words**, as lettered options (`docs/ios-native-swiftui.md` section 7.1). Not yet answered.
- **Q4 asked again with the missing context and lettered options** (section 7.2), including the owner's new point that users supplying their own token is acceptable. Answer to the owner's question: option 1 (the small Vercel function, `apps/proxy`) is what the design uses, but it is built and **not deployed**; today, on the owner's Mac, `npm run web` runs the same proxy inside the dev server with the key in the shell. Not yet answered.
- **Q5 extended.** The whole crossing feature can be disabled with one master switch (`docs/walking-guidance.md` section 3.6).

## 8 December 2026: third round (Q4, Q3)

Reply to the v53 summary, exactly as written:

> 4. go for D, so basically your plan exactly, yeah.
> 3. still don't quite get it.

How this was applied (v54, docs only, no code changed):

- **Q4 answered: option D.** Support both a user-supplied TfNSW key and the shared small function, switchable in Settings, starting with the user's own key on the iPhone (nothing to deploy). The function (`apps/proxy`) stays built for the web page and for later. `docs/ios-native-swiftui.md` section 7.2 now records it as the decision.
- **Q7 (where to deploy the function) is no longer needed now;** it is needed when the hosted web page, or the function option, is wanted for live data.
- **Q3 and Q26 explained a third time,** in simpler words and with one default to say yes or no to (`docs/ios-native-swiftui.md` section 7.1). Not yet answered.

## 8 December 2026: fourth round (Q3, Q6, Q7)

Reply to the v54 summary, exactly as written:

> 3. maybe just go for the github PAT, or a better option might be to deploy on github pages, and download with a custom Access Token, like an API key, for specifically this app, not for github. doesn't need to be mega strong. also, does this data even need to be this gated?
> 6. C, and regional trains + coaches from day dot. Do keep in mind, that the iphone 11 is just a low-end, like the lowest the app must *support*. it will mainly be running on a 14 pro. If it's really that big of a deal, dynamically handle resource usage relative to what's available to use.
> 7. A, because it'll only be running on dev and the phone for now, just while i develop it.

How this was applied (v55, docs only, no code changed):

- **Q6 answered.** All TfNSW modes in Greater Sydney, plus regional trains and coaches from day one. The iPhone 11 is the lowest supported device and the main device is an iPhone 14 Pro; resource use is to adapt to what the device has. New work items X4 (widen the timetable to regional trains and coaches) and X5 (adaptive resource use) in `docs/roadmap.md`; design in `docs/ios-native-swiftui.md` section 8 (proposed, not built).
- **Q7 answered.** Not yet: the function is only needed later, because the app only runs on the dev machine and the phone while it is being developed.
- **Q3 and Q26: the owner's question answered, not yet decided.** `docs/ios-native-swiftui.md` section 7.1 records the answer to "does this data even need to be this gated" (probably not: the data is open-licensed), what GitHub Pages can and cannot do with a token, the GitHub token option, and a two-step proposal.
- **New questions:** Q27 (regional buses, and fares for regional trains and coaches) and Q28 (where X4 and X5 sit in the order, proposed).

## 8 December 2026: fifth round (Q3, Q27, Q28)

Reply to the v55 summary, exactly as written:

> 3. Eh, doesn't matter to have it. just do a public repo i guess.
> 27. sorry I meant coaches. It should support ALL modes of public transport.
> 28. I suppose so yeah. good enough for me.

How this was applied (v56, docs only, no code changed):

- **Q3 and Q26 answered.** A public, data-only repository; nothing to log in to, nothing to expire. New work item X6: the nightly workflow publishes the timetable and walking-graph files into a second, public repository, and the app and `fetch-timetable` download from there. Attribution (Creative Commons Attribution for TfNSW data, ODbL for OpenStreetMap) goes with the data, and the licence page is read once first.
- **Q27 part (a) answered, scope widened.** Recorded as: the app supports all modes of public transport. The assistant reads this as including regional buses (the owner's "coaches" is covered in any case). Modes whose data sources have not been found yet (Parramatta and Newcastle light rail, Manly Fast Ferry, per `docs/tfnsw-data-sources.md`) are part of X4. Part (b), fares for regional trains and coaches, is still open (Q27).
- **Q28 answered.** X4 and X5 sit with X2 and X3, the data work, before M8.

## 8 December 2026: sixth round (Q27 b, Q22, Q24) and the later-feature questions

Reply to the v56 summary, exactly as written:

> 27b. A or C for now, your choice. Then B as an "extras"
> 22. I don't understand, explain further.
> 24. Sure I guess, I don't really mind too much.

How this was applied (v57, docs only, no code changed):

- **Q27 part (b) answered.** The owner left the choice between A (show no fare) and C (A plus a link to the NSW TrainLink booking page) to the assistant, who chose **C** (the link costs almost nothing; the exact page to link to must be checked first). B, real NSW TrainLink fare rules, is an "extras" feature (new work item X7, Tier 4).
- **Q24 answered:** the v35 order for items 1 to 4 is confirmed.
- **Q22 explained further, not yet answered** (`docs/walking-graph.md`, "Plain version").
- **Later-feature questions Q8 to Q13 asked** in one group, each with a proposed default, because none is needed until its feature starts (`docs/open-questions.md`).

## 8 December 2026: seventh round (Q22 and Q8 to Q13)

Reply to the v57 summary, exactly as written:

> 22. I think A is what we want, where it uses our formula, but considers OSM data like crossings, actual path shapes, gradients (inclines/declines), stairs, so on and so forth. So like using OSM to boost the accuracy and situational awareness of our own formulas. Thoughts?
> 8. display a legal disclaimer that the app is not to be used by the driver when on Ls or Ps, and must only be used by the passenger, and that the app and it's developers/maintainers accept no responsibility nor liability for any repurcussions that stem from improper use of the software. Just make it limit the speed limits and whatnot, the same as how it would normally limit a driver.
> 9. Powerboat allowing you to enter vehicle type, motor power values, etc etc. Sailing can be added later as an "extras"
> 10. Yes, but also I believe OpenData provides historical data, and idk about realtime OpenData traffic details.
> 11. Yeah for now. also yes i forgot about Park&Ride, I do want park & ride occupancy and info.
> 12. yep, thats fine.
> 13. Yes that's fine. Yes I have premium.

How this was applied (v58, docs only, no code changed):

- **Q22 answered, and it changes the v43 proposal.** Not "the graph only draws". Planning keeps the formula as its base, and OpenStreetMap features (crossings, real path shape, steps, gradients and so on) feed into it to make the walk times more accurate and situation-aware. New work item X8 (`docs/walking-graph.md`, "Decision, Q22"). Gradients need an elevation source that OpenStreetMap does not supply; none is chosen yet.
- **Q8 answered, and it replaces the proposed default.** Driving mode is available to Learner and Provisional profiles, with a legal disclaimer (passenger only, no liability), and the limits are applied exactly as for any driver (`docs/road-navigation.md` section 4).
- **Q9 answered:** powerboat first with an entered boat profile (type, motor power and so on); sailing is an "extras" feature (X9).
- **Q10 answered "yes" to the proposed default; the owner's question about OpenData was checked** (`docs/road-navigation.md` section 5): historical incidents and volume counts exist, per-road historical speeds were not found; real-time hazards exist.
- **Q11 answered:** deep links for now; Park&Ride occupancy and information wanted.
- **Q12 and Q13 answered:** the proposed defaults; the owner has Spotify Premium.

## 8 December 2026: what to work on next (v59)

> i don't have my phone on me right now, but perhaps we can keep working on whatever is next (Data work or M8+, your pick.)

How this was applied (v59): the assistant picked **M5c steps 2 and 3** (manoeuvre and instruction logic, crossing-prompt logic) because the roadmap puts M5c before M8 and they are pure logic that can be unit-tested without a phone or real data. M8 is next after M5c. The data work (X2, X3, X8) needs real OpenStreetMap data and, for gradients, an elevation source, so it waits for the owner's machine.

## 8 December 2026: response format (v60)

> next is? Give all of your responses in the sections:
>
> # Completed Milestone _____
> <What was completed>
> # Notes
> <Notes>
> # Next Task:
> <info about what's next>
>
> also include that response format in the Claude prompt listed within the zip's docs.

How this was applied (v60, docs only): every response now uses those three sections. No file named as a Claude prompt existed in the docs, so `docs/claude-prompt.md` was created, holding the working rules the owner has set so far and this response format.

## 8 December 2026: the format is approved (v61)

> go on then, also that EXACT format is PERFECT. record that exact format into the prompt thing. then once you return another zip, go for M8

How this was applied (v61, docs only): the response format and the approved example response are recorded word for word in `docs/claude-prompt.md`. M8 follows in v62.

## 8 December 2026: continuing M8 in a new conversation (v62)

> what was this up to? answer, then continue working.

(Sent with `transit-planner-v61.zip` and an export of the previous conversation.)

How this was applied (v62): the export showed M8 in progress, with tests written and the planner source lost from the export. The planner was rewritten against those tests, the spec `docs/multi-stop.md` written, and M8's planner logic delivered. Proposed defaults for the owner: Q29 to Q31.

## 8 December 2026: go on, and list the pending questions (v63)

> go on ig. also please list and explain the pending Q items.

How this was applied (v63): the next item in the order, the iPhone app, was started at its step 1, the engine interface (`packages/bridge`, `docs/ios-native-swiftui.md` section 5.1). The pending questions were listed and explained in the reply. No question's status changed, except Q31, which gained the first real-data timings.

## 8 December 2026: go on; questions answered while work continues (v64)

> go on then. ill answer questions while you work.

How this was applied (v64): work continued on the iPhone app, step 2 (the SwiftUI shell and the golden cases, `docs/ios-native-swiftui.md` sections 5.2 and 5.3). No answers had arrived yet, so the proposed defaults for Q29 to Q32 stand as proposals, and nothing built depends on them.

## 8 December 2026: answers to Q29, Q30, Q31, Q23, Q14 to Q17, then continue (v65)

> 29. As typed. the goal is to say that the user needs to go to X place by X time, then get to Y asap after spending X minutes at X, so on and so forth. you get the idea?
> 30. whatever you suggest.
> 31. huh
> 23.sure
> 14. this is set in .env
> 15. yeah ig
> 16. no clue
> 17. huh
> wont answer the others cause *sparkles* idkkkkk *sparkles*
>
> also continue to the next step.

(Sent with `transit-planner-v64.zip`, in a new conversation.)

How this was applied (v65):

- **Q29 answered: as typed.** The order is fixed by default. The owner's sentence describes a list of stops where each can have a time to be there by and a stay time, then the next stop as soon as possible. That is exactly `arriveBySec` plus `dwellSec` in the planner, so the screen has an "Arrive by" and a "Stay (min)" field on every stop, plus "Not before" for places that open later. "Best order" is a switch that is off by default and shows how much time it saves.
- **Q30 answered: "whatever you suggest".** OR-Tools is dropped, as proposed.
- **Q31, "huh", not answered.** The proposal stands, and the question was not understood, so it is explained here in one line: the exact best-order search gets very slow as stops are added, so the app only does the exact search for 4 stops or fewer until it has been timed on the iPhone 11. Above that it uses a faster method that finds a good order but does not prove it is the best.
- **Q23 accepted ("sure"), Q14 and Q15 answered** (domain read from `.env`; `preview` is the default link style). Trip sharing is still deferred, so nothing was built for them.
- **Q16 ("no clue") and Q17 ("huh").** Q16: the assistant chose Upstash through the Vercel Marketplace, because M6 is deferred way later. Q17: the proposal stands (name typed each time). Both are marked as the assistant's choice in `docs/open-questions.md` and can be changed by saying so.
- **Q18 to Q22 and Q32 not answered ("idk").** Where a proposal was written, it stands as the default. Q19 and Q21 stay queued.
- **"Continue to the next step."** The next item in the order set on 8 December (M8, the iPhone app, M7, M6) is the M8 screen, which the spec listed as not done. Built for the web app in v65 (`docs/multi-stop.md` section 7). The iPhone multi-stop screen follows with the rest of the iPhone app.

## 8 December 2026: go on (v66)

> go on then.

How this was applied (v66): the previous turn ended with "Next after that is the iPhone multi-stop screen", so that is what was built. Because the earlier working copy was lost between conversations, v65 was first rebuilt from the v64 zip and the recorded edits, re-tested (567 pass) and delivered. Then the iPhone multi-stop screen was written (`docs/multi-stop.md` section 8, `docs/ios-native-swiftui.md` section 5.4). It is not compiled: there is no Mac or Swift toolchain here. No question needed an answer to proceed. Q18, Q20 and Q32 still keep their proposed defaults.

## 8 December 2026: recreate and continue (v67)

> recreate and continue the following work.

(Sent with `transit-planner-v66.zip` and an export of the previous conversation's last turn.) How this was applied (v67): that turn had started M7 ("onward" after the M8 and iPhone steps) and its files were not in the zip, so they were rebuilt from the export and finished (`docs/walking-prediction.md`).

## 8 December 2026: next (v68)

> that's correct yes. next! also, what commands do I run to build and run on my phone, as well as doing all tests and whatnot

How this was applied (v68): "that's correct yes" confirmed the proposed default that "learn from my walks" is off until the owner turns it on. "Next" was M7 slice 2 (`docs/walking-prediction.md` section 8). The commands question was answered in the reply (one block: tests, typecheck, web build, iPhone prep, then Xcode); `apps/ios/README.md` and `scripts/pending-tests.sh` already hold the same steps.

## 8 December 2026: the iPhone app is bare (v69)

> the app is kinda bare and useless

Asked which app and what lacked: the iPhone app (SwiftUI); missing features, hard to use and looks plain. I proposed an order (map and journey card, fares, live delays and alerts, follow this journey, a visual pass).

> defaults i guess

How this was applied (v69): the proposed order is accepted and recorded in `docs/ios-native-swiftui.md` section 5.5. Slice 1 (the map and journey card) is built. The M7 slice 3 pick is put back behind the iPhone pass.

> uh huh
> go on

How this was applied (v70): "uh huh" was taken as an acknowledgement, so the next slice waited for a build of v69. "go on" meant carry on without waiting: slice 2 of the iPhone pass (fares) was built on top of the uncompiled slice 1.

> onward.

How this was applied (v71): carry on with the iPhone pass without waiting for a build. Slice 3 (live delays with the owner's own key) was built. Alerts were split off as slice 3b so this slice could be tested in TypeScript.

## 8 December 2026: continue (v72)

> continue.

(Sent with `transit-planner-v71.zip` in a new conversation, with no other message.)

How this was applied (v72): the v71 entry named alerts as slice 3b of the iPhone pass, split off from slice 3, so that was built next (`docs/ios-native-swiftui.md` section 5.5): the phone downloads the service alerts feed with the owner's key and shows the alerts that touch each journey. No question needed an answer. Slice 4, follow this journey, is next.

## 8 December 2026: next (v73)

> next

How this was applied (v73): the v72 reply named slice 4 of the iPhone pass, follow this journey, as next, so that was built (`docs/ios-native-swiftui.md` section 5.5, `docs/navigation.md`). The wording of the iOS location prompt is a proposed default (Q33). Slice 5, the visual pass, is next.

## 8 December 2026: the zip alone (v74)

(`transit-planner-v73.zip` sent in a new conversation with no text at all.)

How this was applied (v74): an empty message with the zip was treated like "continue" and "next" before it (the same as v45 and v72): do the next unfinished item. The v73 reply named slice 5 of the iPhone pass, the visual pass, as next, so that was built (`docs/ios-native-swiftui.md` section 5.5). If the zip alone was meant to ask for something else, say so and it will be changed.

## 8 December 2026: onward (v75)

> ONWARD

How this was applied (v75): "onward" has meant carry on without waiting for a build (v71). The v74 reply offered "your pick" as the alternative to a Mac build, so the next M7 item that needs no Mac, key or phone was done: item 3 of `docs/walking-prediction.md` section 9, recording which model a walking log was made with and clearing it when the model changes. Item 2 (the bridge call and iPhone screen for the walking pace) needs the Mac and was left. No question needed an answer.

## 8 December 2026: onward again (v76)

> ONWARDDDDDDDDDDDDDDDDDD

How this was applied (v76): carry on without waiting for a build, as before. The next item in the roadmap order that needs no Mac, key or phone was M5c's missing data (`docs/walking-guidance.md` section 5: "the walking graph does not yet keep what these need"), so the graph now keeps crossing kinds. Road class, junction sides, street names and landmarks are still not kept. No question needed an answer.

## 8 December 2026: onwards (v77)

> GUH

How this was applied (v77): not understood; the reply asked what it meant and offered junction sides as the default.

> ONWARDS

How this was applied (v77): taken as "go". M5c junction sides were built (`docs/walking-guidance.md` section 4).

## 8 December 2026: the zip alone again (v78)

(`transit-planner-v77.zip` sent in a new conversation with no text at all.)

How this was applied (v78): an empty message with the zip was treated like "continue" (the same as v45, v72 and v74): do the next unfinished item that needs no Mac, key or phone. The v77 entry named road class as the known weakness of junction sides, so the graph now keeps road class and bridge/tunnel per edge and junction counts skip footpaths and lanes (`docs/walking-guidance.md` section 4). If the zip alone was meant to ask for something else, say so and it will be changed. No question needed an answer.

## 8 December 2026: next (v79)

> next

How this was applied (v79): the v78 reply named implicit crossings as next, so that was built (`docs/walking-guidance.md` sections 3.1 and 4). One default was set by the assistant and is open to change: roads count from residential up, not the literal "above a service road or a path", so pedestrian streets give no prompt. No question needed an answer.

## 8 December 2026: onward (v80)

> onward

How this was applied (v80): the v79 reply named street names as next, so that was built (`docs/walking-guidance.md` sections 2.1 and 4, `docs/walking-graph.md`). Two choices of the assistant are open to change: a name is spoken only in the "now" stage and only for residential, living and pedestrian streets (the spec says names only where easy to confirm and never the only cue), and the name of the way the route runs on is used, so a sidewalk without a name gives no name. No question needed an answer.

## 8 December 2026: continue (v81)

> continue

How this was applied (v81): carry on with the next item that needs no Mac, key or phone. The v80 entry named its own limit (a walk on an unnamed sidewalk gets no street name, and Sydney's sidewalks are widely mapped that way), so that was fixed before landmarks: an unnamed footpath now takes the name and class of the road beside it (`docs/walking-guidance.md` section 4). The distances (20 m for a sidewalk, 10 m for other paths) and the 25 degree parallel limit are the assistant's first guesses and open to change. No question needed an answer.

## 8 December 2026: go on (v82)

> g onnnn

How this was applied (v82): read as "go on". The v81 reply named landmarks as next, starting with station entrances from the tiles already downloaded, so that was built (`docs/walking-guidance.md` sections 2.1 and 4). The bigger download that other landmarks need is a decision for the owner, asked as Q34 with a proposed default. The 15 m reach off the route and the wording choices are the assistant's and open to change.

How this was applied (v83): the v82 question Q34 was answered "defaults", so the proposed default was built: a separate landmark download (`scripts/fetch-landmarks.sh`), parks, public buildings and lone station entrances as point landmarks in `WGR7`, reported along walks and worded by name in app-core (`docs/walking-guidance.md` section 2.1).

> next

How this was applied (v84): read as "go on". v83 left a screen and native audio as the big items, which are larger than one step and need the real data first, so the smaller thing the pending checks kept asking for was built: `npm run walk-guidance`, to see a walk as the planner would say it on your real graph.

> next. also dont forget the response format mentioned in the docs

How this was applied (v85): the response format in `docs/claude-prompt.md` is used from this reply on (v83 and v84 replies missed it). "Next" took the next unbuilt row of the crossing situation table that the graph can give: rail crossings (`docs/walking-guidance.md` 3.5).

> onward

How this was applied (v86): read as "go on". The v85 reply named slip lanes and shared paths as next, so they were built (`docs/walking-guidance.md` 3.5), in the response format of `docs/claude-prompt.md`.

> go on

How this was applied (v87): read as "go on". The v86 reply named busway crossings and roads with no footpath as next, so they were built (`docs/walking-guidance.md` 3.5), in the response format of `docs/claude-prompt.md`.

> go on

How this was applied (v88): read as "go on". The v87 reply named the walking guidance screen as next, so the session logic (`docs/walking-guidance.md` 6) and the web panel were built, in the response format of `docs/claude-prompt.md`.

> go on

How this was applied (v89): read as "go on". The v88 reply named a way back when off the walk as next, so it was built (`docs/walking-guidance.md` 6), in the response format of `docs/claude-prompt.md`.

> go on

How this was applied (v90): read as "go on". The v89 reply named moving on to the next walking leg as next, so a "Next walk" button was built (offered, not automatic), in the response format of `docs/claude-prompt.md`.

> go on

How this was applied (v91): read as "go on". The v90 reply named a "pretend I am here" test box as next, so it was built (`testFix` and the panel's test controls), in the response format of `docs/claude-prompt.md`.

## 9 December 2026: iOS first, parity between web and iOS, saved trips, progress page (v92)

> Yes, because all of the features should be available on the iOS app. The iOS app is the main app, the web version is like a planner. Like how the trip planner website from transport nsw only works as a planner, but the Opal Travel app has trip tracking and saving trips and all that jazz.

> Yes to the saved trips, but the web planner analogy was just an example to clarify my meaning. The web version should have all the features, but no features should be missing from the iOS app. The app should be designed in a way that focuses on the iOS app as the main thing, and the web app second. So it should be designed with iOS as the main interface, but make things work and testable on the web view first (where possible) as it’s easier to test on web without rebuilding the whole iOS app onto my phone every time. Record this into the plan as well. And include in the Claude prompt section of the docs to update the html each time, and return it both in the zip and separately as an artefact. And put the HTML into the zip as well yourself now as well please :3.

> To make sure I was clear, I would like all of the “web only” features to be present in the iOS app. The web version should never have anything that the iOS app will be missing. All features must be present in both unless explicitly specified.

How this was applied (v92, docs and the progress page only, no code): the later two messages replace the first one's "planner only" reading; the web version keeps every feature. The rule is in `docs/roadmap.md` section 5, `docs/architecture-plan.md` and `docs/claude-prompt.md`. Saved trips is a new milestone, M15, specified in `docs/saved-trips.md` with proposed defaults (placement in the order is proposed, not set by the owner; see `docs/open-questions.md`). The four web-only subtasks (the data browser, the vehicle view and notes, the walking-prediction screen, and the multi-stop web screen's iPhone counterpart where not yet compiled) now each have an iPhone subtask. The progress page is `docs/progress.html`, rebuilt for this version and delivered in the zip and separately as an artefact.

## 9 December 2026: defaults, keep going (v93)

> Defaults? IDC. Do whatever. Just keep going

> recreate and continue the in-progress work.

How this was applied (v93): "defaults" was taken as accepting the proposed M15 placement (Tier 2, after M7) and no sync between iPhone and web, so both are now recorded as settled by the owner in `docs/open-questions.md`. The second message came with the v92 zip and an exported context file; the work in progress there was the iPhone side of walking guidance (the v92 reply named M5c as next), which had been started and not delivered, so it was rebuilt from v92. The v92 log entry had three typographic characters written as escape codes; they are now the real characters, wording unchanged. Reply in the format of `docs/claude-prompt.md`.

> go on

How this was applied (v94): read as "go on". The v93 reply named the iPhone walking parity gap (next walk, sideways test) as next, so both were built through the bridge, in the response format of `docs/claude-prompt.md`.

> go on.

How this was applied (v95): read as "go on". The v94 reply named M8's iPhone screen as next. Its form logic was a line-for-line Swift copy (against the owner's rule to avoid writing code twice), so the shared TypeScript was exposed through the bridge and a parity test now keeps the copy honest, in the response format of `docs/claude-prompt.md`.

next

How this was applied (v96): read as "next". The v95 reply named the accuracy control and audio ducking as next, so both were added to the iPhone walking screen, in the response format of `docs/claude-prompt.md`.

> recreate and continue the unfinished work.

How this was applied (v97): the second message came with the v96 zip and an exported context file whose last work was reading the M7 code to design the iPhone bridge for walking pace. The roadmap order and the platform rule put that next, so it was built, in the response format of `docs/claude-prompt.md`.

> go on

How this was applied (v98): read as "go on". The v97 reply named the M7 population model trainer as next, so it was built and tested on made-up walks, in the response format of `docs/claude-prompt.md`. Q35 was added because no real training data exists.

> keeeep goin.

How this was applied (v99): read as "keep going". The v98 reply named M15 saved trips as next, so it was built for the web and the iPhone together (platform rule), in the response format of `docs/claude-prompt.md`.

> can I make that big command find my team_id itself (ask me to select from the list using arrow keys if multiple are found)? and the TfNSW api key is already in the terminal environment.
> i want this as something i can run in my terminal, not as a sh file. i want to paste it into the terminal in the project root.
> fix that issue, record the results and what they mean, then give a command to only run what failed or needs to be re-run.

How this was applied (v106): the owner ran the whole test pass on a Mac and sent back the results zip and the v105 project. The test command was changed to find the Xcode team itself (an arrow-key menu when there are several, and a pasteable block instead of a script file, with the key read from the environment). The one failing check, a Swift compile error in `MultiStopParityTests.swift`, was fixed; the results and what they mean were recorded in `docs/test-results.md`, `STATUS.md` and `docs/progress.html`; and a command that re-runs only what failed or went stale was given in the reply.

> command to unzip that (in downloads) over mine (s\cwd, and find+remove all stale, outdated, or unused data files or test outputs.

How this was applied (v106): a pasteable block that unzips `transit-planner-v106.zip` from Downloads over the current folder (leaving `data/`, `node_modules` and `DerivedData` alone) and lists stale test outputs, asking before deleting.

(The next message was the re-run zip.) How this was applied (v106b): the re-run results were read and recorded as Run 2 in `docs/test-results.md`, `STATUS.md` and `docs/progress.html`.

> so what's next?
> 4.

How this was applied (v107): the assistant had listed four options; "4" was read as the fourth, the next milestone in the owner's order (M8, the iPhone app, M7, M6). M8's iPhone screen already passes its tests, so the remaining iPhone gap found was walking directions with the screen off (`docs/walking-guidance.md` section 3: background location and audio), built as v107, in the response format of `docs/claude-prompt.md`.

> go on, dont forget to read the claude prompt in the zip.

How this was applied (v108): the prompt was read (`docs/claude-prompt.md`): this delivery is the full versioned zip and uses its response format. With "go on" the next roadmap item taken was the iPhone gap against the platform rule that can be built and tested here: M5a vehicle view and notes on the iPhone (`docs/vehicle-features.md` section 14). The earlier partial zips (v106b docs, v107) did not follow the prompt; v107's changes are inside this zip.

> Go on I guess
> Continue

How this was applied (v109): M7 has nothing left that can be built without real walks (Q35), and M5c's last step was v107, so the remaining buildable items were checked instead: the stale vehicle cut-off turned out to be built already (corrected in the results doc), the Sydney Trains trips with no service date were analysed from the Run 2 log (a timetable age or version gap, with the check to confirm), and the new Swift models were checked against the engine's real output.

> redesign the iOS UI to be more polished, like a real app, and then automate every test you can, then send a command to run all them tests you're waiting on, and any other commands you want me to run.

How this was applied (v110): the iPhone screens were redesigned on one design system (`docs/design.md`); the web checklist items that need no key became 13 Playwright tests that were run here in a real headless browser (13 pass); the iPhone hands-on checks became a SwiftUI screen test target with screenshots and accessibility audits; and `run-everything.txt` runs every test, the pending ones included, and zips the results. See `docs/testing.md`.

> am I running it with my iphone 14 plugged in or the 11? ... the 14 pro is my testing device.
> ok so uh its running on the wrong device. it's running on my mother's phone instead of on mine.

How this was applied (v111): the test device is the owner's iPhone 14 Pro (the 11 comes at the end). The command no longer has a phone built in: it asks which connected device to use, by name. The cause was a phone id carried over from an earlier run's logs.

> how do i control c out of this? I can't apply that zip nor run the new one??? (terminal output of the v110 run: browser test 1 failed twice, pending-tests FAIL, screen test testDarkMode failed, then a Password: prompt in the phone step)

How this was applied (v112): how to get out of the stuck terminal was explained (close the tab); the first browser failure was reproduced and fixed; the rest need the logs. The Password: prompt came from the phone step of the old v110 command.

> replicate and continue the unfinished work in this chat. If you need any more files or context, please ask. Also please read the claude prompt md
> (attached: transit-all-20261212-113023.zip, the v112 project zip, and an export of the previous conversation)

How this was applied (v113): the results zip was read in full. Three causes found and fixed: the background modes never reached the Info.plist (now an `info:` block in `project.yml`), the two screen tests looked for the Steps card before scrolling to it (they now scroll), and `npm audit` flagged Playwright (now 1.66.0). The accessibility audit now names the element of each issue. `docs/claude-prompt.md` was read first and its response format is used.

> replicate and continue the unfinished work in this chat. If you need any more files or context, please ask. Also please read the claude prompt md
> (attached: transit-all-20261212-135303.zip, transit-planner-v113.zip, run-everything.txt, and an export of the previous conversation)

How this was applied (v114): the previous conversation stopped after two web fixes and before the iPhone ones; those two were redone on the v113 zip, the second run's zip was read in full, and the iPhone accessibility items that name an element were fixed. `docs/claude-prompt.md` was read first and its response format is used.

> (attached only: transit-all-20261212-143835.zip, the results of the v114 run)

How this was applied (v115): the zip was read in full; everything passed. Docs updated with the result and a reading of the remaining accessibility lines. No code changed.

> defaults is fine.

How this was applied (v116): taken as the answer to the accessibility question (leave the remaining audit lines as collected until checked on the phone), then the next task was done: Follow, several stops and walking directions restyled to the new look.

> Can I have the following changes as well:
> * Have it geocode the inputted locations, so places, addresses, and other stuff all work and maybe even names of people from the user's contacts.
> * Allow multi-person trips, so like i can say like "two adults, one senior, and one youth are coming" and it calculates the total cost.
> * An option to compare the Opal fare against fuel costs (user can enter their car's brand, model, year, and odometer, and fuel price, as well as optionally time+distance for externally calculated driving routes, and it then calculates which is cheaper, and by how much. including tolls. This is an unimportant feature for when we start road nav work.
> * Oh yeah, i forgot to add tolls to the roadmap and features list!
> * Follow is kind of missing the point. the goal is for it to be like how waze does it. you click follow, and it then opens like a live navigating view, starts a Navigation session so it shows up on the dynamic island and lock screen and can be viewed while locked.
> * The Journey screen (well, almost all of them really) all feels really oversized and cramped and you have to scroll a ton to see basic info, or is nested behind views in views in views.
> (attached: transit-all-20261212-155842.zip, the results of the v116 run)

How this was applied (v117): the zip was read (all passed). Request 1 became M17 and was built for the iPhone; 2 became M16 and was built (TypeScript tested); 3 and 4 became M10i and M10j on the roadmap with a spec; 5 became M18 with a spec (the Live Activity needs a new Xcode target, so it is not mixed into this round); 6 became a first compact pass on home and journey plus a standing rule.

> go on

How this was applied (v118): taken as "carry on with the next task now", with the defaults proposed in the last reply (Apple Maps lookup on by default; the old Follow list kept as a Steps sheet). The next task was M18 step N1. No new results zip came with it, so v117's Swift is still uncompiled underneath this round.

> go on

How this was applied (v119): again with no new results zip. Did the low-risk work (a compile review of the uncompiled Swift, tighter result rows and saved trips) and held back N2, which adds an Xcode target.

> replicate and continue unfinished work.

Sent with the v119 delivery, its run results zip and an export of the previous conversation (13 December). How this was applied (v120): the results were read, the screen test failures fixed, and M18 step N2 built.

> replicate and continue unfinished work.

Sent with the v120 delivery, its run results zip and an export of the previous conversation (13 December), which had been cut off partway through building the journey options and walking paths. How this was applied (v121): that work was rebuilt on v120, finished, tested and packaged.

Sent with the v121 delivery, its run results zip (14 December). How this was applied (v122): the two failures from the run were read and fixed.

> also, btw, by the timeline i meant have a timeline of the v___ patches, so it's a clear linear completion, as right now its absolutely not linear, every single one has partial completion. postpone all manual checks to the very very end because if i find an issue ill mention it along the way.

> also, can we have the command in run-everything have a picker at the start to pick between: full test suite or recommended for this patch. Because I don't want to be redownloading things and re-testing things that the latest patch(es) havent touched for that patch and wasting time/data/battery.

> ok next? also make sure the next zip you send includes the revised prompt and html, as well as the updated sections of the claude prompt markdown file.

Applied (v123): the Timeline is one straight line of patches with the owner's checks at the very end; `run-everything` asks full or recommended; the v122 run was read and its one failing timing test fixed; this zip carries `docs/claude-prompt.md`, `docs/progress.html` and `scripts/run-everything.txt`.

> continue work

Sent with the v123 zip, run-everything, the progress page and the Claude prompt, with no new run results (14 December). How this was applied (v124): took the next item in the plan, X4, and built the regional part (see `STATUS.md`).

> defer X5 to way later once all nav modes have been sorted, ssame for X6. continue onto m5a onward

How this was applied (v125): X5 and X6 moved after M13 in the roadmap and progress page; built the iPhone vehicle browser and notes search (M5a).

> go on

How this was applied (v126): took the next item, M5c, and built the crossing prompt settings the owner asked for on 8 December.

> go on

How this was applied (v127): finished the main M5c settings: delivery, lead time and the chime.

> go on

How this was applied (v128): taken as no "skip", so the last M5c settings were built.

> continue work

Sent with the v128 zip, `run-everything.txt` and `progress.html` (14 December), no new run results. How this was applied (v129): took the next patch on the Timeline, M5a "Other modes" (X2 and X4 have only your checks left), and built it on web and iPhone; see `STATUS.md`.

> go on. do m16 and m17

How this was applied (v130 and v131, one zip): M16 web screen (several people, totals) and M17 web address search (geocoder chosen: Nominatim, kept; tests added); see `STATUS.md`.

> continue work

Sent with the v131 zip, `run-everything.txt` and `progress.html` (14 December), no new run results. How this was applied (v132): took the next patch on the Timeline, P1 "Footpaths on the web map". The web map already drew footpaths (the Timeline note "web has no walk line yet" was out of date), so the patch made it follow the same rule as the iPhone (`drawnWalk`, no line between two platforms of one station); see `STATUS.md`.

> continue

How this was applied (v133): took the next patch on the Timeline, M1 "iPhone data browser": seven bridge calls and the Swift screens (stops, routes, runs, overview, stops near me), timetable only; see `STATUS.md`.

> go on

How this was applied (v134): took the next patch, the live part of M1: delays on the iPhone stop page and service alerts on stop and route pages, with the bridge calls behind them; see `STATUS.md`.

> continue

How this was applied (v135): took the rest of M1, the three web-only parts of the data browser on the iPhone: the all-alerts page, small maps and live "on the road now" runs; see `STATUS.md`.

> continue work

How this was applied (v135): a new conversation, given the exported notes of the one above and the v134 zip. Finished and packaged v135; see `STATUS.md`.

> go on

How this was applied (v136): route shape lines on the iPhone data browser maps; see `STATUS.md`.

> go on

How this was applied (v137): route shapes on the iPhone journey and Follow maps; see `STATUS.md`.

> go on

How this was applied (v138): M10a, driving guidance wording, logic and tests only; see `STATUS.md`.

> continue work

Sent with the v138 zip and `run-everything.txt`, no new run results. How this was applied (v139): took the next patch on the Timeline, M10b lane awareness, logic and tests only; see `STATUS.md`.

> go on

How this was applied (v140): M10c, licence profiles, logic and tests only, taking the proposed default of leaving International out; see `STATUS.md`.

> go on

How this was applied (v141): M10d, live hazard reader and arrival-time basis, taking the proposed default of posted speeds; see `STATUS.md`.

> go on

How this was applied (v142): M10e, driving preference rules and costs, all off by default; see `STATUS.md`.

> https://opendata.transport.nsw.gov.au/data/dataset/road-and-speed-data this holds the data you wanted. and complicated intersections are a calculated attribute based on the road graph data of said intersection,

How this was applied (v143): added the junction complexity score, recorded the datasets and corrected the earlier finding on historical speeds; see `STATUS.md`.

> go on

How this was applied (v144): M10f, Park&Ride reader and option list, logic and tests only; see `STATUS.md`.

> go on

How this was applied (v145): M10g, cycling spec and costs, preferring separated paths and quiet streets; see `STATUS.md`.

> continue work

Sent with the v145 zip, `run-everything.txt` and `progress.html` (14 December), no new run results. How this was applied (v146): took the next unbuilt part of M10 in the roadmap order, M10h, first slice: the road graph and a least-cost route for driving and cycling, logic and tests only; see `STATUS.md`.

> go on

How this was applied (v147): M10i and M10j, the typed-input cost comparison and the toll trade, logic and tests only; see `STATUS.md`.

> go on

How this was applied (v148): M10h second slice, turn restrictions in the road graph, logic and tests only; see `STATUS.md`.

> go on

How this was applied (v149): M10h third slice, traffic light waits, licence speed caps and tolled distance in the road graph, logic and tests only; see `STATUS.md`.

> onward!

How this was applied (v150): the avoid list's leftovers, avoided areas and preferred streets, in the road graph, logic and tests only; see `STATUS.md`.

> what do you need me to do/run

Answered in the reply: run `run-everything.txt` from the project root, pick Recommended, send back the Desktop zip.

> can we work on what doesnt reqiure me for now?
>
> also, in the html, tag every version/milestone with "User Required" or "No User Required" or smth, to indicate what can and can't be done without me at that point in time.

How this was applied (v151): the progress page tags every timeline circle, milestone and unfinished subtask User Required or No User Required, with the reason, and has an Only No User Required button; and the first slice of M11 boating was built because it needs nothing from the owner; see `STATUS.md`.

> go on, work on whatever you can do without me now ... work until nothing is left that you can work on without me.

How this was applied (v152): M11 second slice, restricted areas, speed zones, caution areas, tide height and predicted traffic in the boat planner, logic and tests only; see `STATUS.md`.

> go on, ... work until nothing is left that you can work on without me.

How this was applied (v153): M11 third slice, marks, turn rounding and re-route checks, logic and tests only; see `STATUS.md`.

> go on, ... work until nothing is left that you can work on without me.

How this was applied (v154): X9 first slice, sailing speed by wind angle and the fastest tack or gybe plan to a mark, logic and tests only; see `STATUS.md`.

> go on, ... work until nothing is left that you can work on without me.

How this was applied (v155): X9 second slice, sailing on the water grid so tacks go round land; X7 NSW TrainLink fares researched and not built because the official source has no unit count per station and no current figures, written up in `docs/trainlink-fares.md`; X5 and X7 re-tagged User Required on the progress page; see `STATUS.md`.

> Continue

How this was applied (v156): M11 live position and progress logic (dead reckoning, leg progress, off-route flag, accuracy statements), logic and tests only; see `STATUS.md`.

> (pasted the run output: simulator build failed, invokeWithBytes and decode inaccessible due to private)

How this was applied (v157): fixed the two Swift compile errors the owner's run found (private members used from an extension in another file); see `STATUS.md`.

> (uploaded all-ios-ui-tests.log and the Desktop zip; asked if the screenshots were wanted)

How this was applied (v158): recorded the passing 17 December simulator run, reviewed the screenshots and let the walk directions row wrap; see `STATUS.md`.

> let's do Sailing and Opal against driving, because they seem to be quick wins. then we can get some movement going on "Drive then Walk".

How this was applied (v199): screens for both on the web and the iPhone, sailing planned on the real water file format; see `STATUS.md`. Drive then walk is next.

> go on

How this was applied (v200): drive then walk, first combined trip, with the proposed default that parking prices and booking links wait; see `STATUS.md`.

> it built.

How this was applied (v201): walking guidance from the car park; see `STATUS.md`.

> next

How this was applied (v202): driving on the web, the next gap that could be built and tested without the owner's phone, key or machine; see `STATUS.md`.

> what remains for the ios app?
> keep going on what you can

How this was applied (v203): the iPhone items needing no data or decision, then cycling on the web; see `STATUS.md`. Tides and restricted areas on the boat screen were left: they need area data wired in from downloaded files.

> *next*

How this was applied (v204): navigation marks in sail planning; see `STATUS.md`.

> onward

How this was applied (v205): road choices on the web drive page; toll prices and Park&Ride left for the owner's decision on the proxy.

> go on

How this was applied (v206): taken as "default" to the question in the v205 reply: the proxy may use the key for toll prices and car parks, off unless switched on.

> now lets redesign the iOS app's entire UI and flow to feel like a real navigation app

How this was applied (v207): the front door first; see `STATUS.md`.

> go on

How this was applied (v208): the driving guidance screen of the redesign; see `STATUS.md`.

> onward

How this was applied (v209): walking and cycling guidance in the new layout; see `STATUS.md`.

> next

How this was applied (v210): the transit screens of the redesign; see `STATUS.md`.

> automate the simulator to save screenshots (and whatever else you need and are waiting on) to a singular .zip in my Desktop (or multiple if any are over 28mb in size).

How this was applied (v211): `scripts/ios-report.sh`.

> [uploaded the v211 report zip]

How this was applied (v212): fixes for what the screenshots showed; see `STATUS.md`.

> while that's running, a change that wont need any UI testing; could we please give it the ability to fetch it's own map tiles in the app itself (if needed) so it can navigate to places a bit further away than just like a small area i pre-downloaded

How this was applied (v213): read as the road data routing uses (Apple's map pictures already load anywhere); see `STATUS.md`.

> [uploaded the v212 report zip]
> continue working on this, but first summarise the context file. If you need any additional files, ask for them.

How this was applied (v214): the context file was summarised, then the fixes for what the screenshots showed were made on v213; see `STATUS.md`.

> [uploaded the v214 report zip]

How this was applied (v215): the next item named after v214, pick-up and set-down rules; see `STATUS.md`.

> [pasted the fetch and build output, and uploaded the v215 report zip]

How this was applied (v216): fixes for what the report showed and the early "You have arrived"; see `STATUS.md`.

> continue work.

(Sent with a context export from the v214 to v216 conversation and the v216 report zip.)

How this was applied (v217): the next task named after v216, making journey walk times match the walking guidance; see `STATUS.md`.

> continue work

(Sent with a context export and the 2 January 14:35 report zip. The export ends with: "keep Transit Planner's zips and headings".)

How this was applied (v218): traced the report's wrong walk guidance and fixed it; zips and headings kept; see `STATUS.md`.

> [uploaded the v218 report zip]

How this was applied (v219): fixed the screenshot test that could not tap the walk button, and timed a last walk to a stop with the last-walk estimate; see `STATUS.md`.

> [uploaded the v219 report zip]

How this was applied (v220): the next task named after v219, footpath checks for changes between stops; see `STATUS.md`.

> go on

(After the v220 report check.)

How this was applied (v221): the proposed default, places carried into Cycle and Boat; see `STATUS.md`.
