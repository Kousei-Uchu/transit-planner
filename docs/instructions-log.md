# Instructions and decisions log

Standing instructions from the project owner, kept here so they travel with the code. Newest last. Quotes are verbatim.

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
