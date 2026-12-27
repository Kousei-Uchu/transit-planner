# Personalised walking prediction (M7)

Status (v75: a log now records which model made it, section 4; v68 below): slice 1 (v67) is pure logic; slice 2 (v68) uses it in the web app, **unverified in a browser**. The iPhone app uses it through the bridge from v97 (Swift written, not compiled). No real walk has ever been logged, and the population model (section 6) does not exist. Thresholds below are first guesses.

Owner's order: "M8, iphone app, M7, M6" (8 December). Plan source: `docs/architecture-plan.md` section 8 (LightGBM quantile models, TypeScript tree evaluator, personal calibration on the device, no raw GPS leaving the phone by default).

## 1. The idea in one paragraph

The search asks a `WalkEstimator` for every walk (getting to the first stop, changing vehicle, getting from the last stop). Today that is the tuned baseline in `packages/engine/src/walking.ts`. M7 adds corrections *behind the same interface*, so the search code does not change: (a) the person's own pace, learned from walks they really did; (b) later, a population model trained offline. Both correct the baseline's number rather than replace it.

## 2. Where the code is

| Piece | File | What it does |
|---|---|---|
| Calibration maths, estimators, tree evaluator, `personalisedWalking` | `packages/engine/src/walkmodel.ts` | Log of how far each walk was off, personal factor and spread, `PersonalWalkEstimator`, `TreeWalkEstimator`, model file parser |
| Timing one walk from GPS fixes | `packages/app-core/src/walkRecorder.ts` | Pure state machine: start zone, end zone, gaps, accuracy |
| Saving the log | `packages/app-core/src/walkCalibration.ts` | Storage seam (`CalibrationStore`), load, learn, reset |
| The switch, pace sentence, watching a journey's walks | `packages/app-core/src/walkLearning.ts` | `WalkLearningSettings` (off by default), `describePace`, `startJourneyWatches`, `feedJourneyWatches` |
| Web app | `apps/web/src/lib/walkStore.ts`, `components/WalkPacePanel.tsx`, `NavigationPanel.tsx`, `worker/planner.worker.ts` | IndexedDB store (`transit-walks`), the panel, timing during "Follow this journey", engine rebuilt with the pace |

## 3. Personal calibration

- Each clean walk adds one number to the log: the natural log of (actual seconds / planned seconds). The log keeps the newest 200, so a change in fitness or shoes can show up.
- A walk is refused, with a plain reason, when it is too short to tell anything (under 30 s planned or 30 m straight), when the numbers are invalid, or when it was more than 2.5 times or under 0.4 times the plan (probably a shop stop or a lift, not a plain walk).
- The personal factor is the **median** of the log (so one odd walk does not move it), shrunk towards 1 by n / (n + 8) (one walk is not believed; 40 walks nearly are), and kept between 0.6 and 1.8.
- The optimistic and conservative times follow the person's own 10th and 90th percentile walks once there are at least 5, blended with the baseline's range until then.
- Confidence goes from 0.3 (the baseline's own figure) towards 0.8 as walks accumulate.
- With no walks the estimate is identical to the baseline's (tested).

## 4. The one rule that keeps it correct

**An observation is recorded against the estimate that sits directly under the personal layer, never against an already personalised number.** Otherwise the correction would compound: a walker 30% slower than planned would be planned 30% slower, then walk at the planned pace, then be logged as "on time", then drift back.

`personalisedWalking({ summary, model })` returns `walk` and `transferWalk` (for the engine) and `referenceWalk` and `referenceTransferWalk` (what a walk's planned time must come from when it is logged). With a population model in use, the reference includes the model, so the personal factor measures only what is left over. Consequence: **a log made with one model is not valid for another model**, so the log is cleared when the model changes. **Enforced since v75:** `CalibrationState` has an optional `modelId`, the fingerprint `walkModelId(model)` makes (a hash of the model's features, trees and confidence, not its note; absent when there is no model). `loadCalibrationChecked(store, modelId)` throws away a saved log with walks in it whose `modelId` differs, saves the empty log and returns `cleared: true` so a screen can say so; `loadCalibration` does the same and returns only the state; `resetCalibration` and new observations keep the id. A log made with no model counts as different from any model. Old saved logs have no `modelId`, so they stay valid until a model first appears. **No screen shows the "cleared" message yet and nothing passes a model id yet, because no model exists (section 6).**

## 5. Recording a walk

`startWalkWatch(from, to, baselineSec)` then `updateWalkWatch(watch, fix)` on every position fix. Timing starts from the **last** accurate fix inside 40 m of the start before the person leaves that area (so standing at the start is not counted; found and fixed in v68) and stops at the first accurate fix within 40 m of the end. A long quiet spell inside the start area is fine (browsers report only changes); a long gap after leaving it drops the walk. The time is scaled up to the whole straight line, so a loose radius does not make walks look quick. A walk is dropped (with a reason) when:
- position was lost for more than 90 s after timing began;
- the clock went backwards;
- the walk covers under 60% of the straight line once the start and end zones are taken off (too short to time).

Fixes worse than 50 m accuracy are ignored for starting and finishing. Dropping unclean walks costs a little data and nothing else.

**Known weakness:** timing uses straight-line distance, not the path walked, so a person who is delayed at a crossing is logged as slower. That is by design (the baseline has the same blind spot, and the person's real delays are what the factor should absorb), but it also means a walk with a long wait at a signal teaches the pace, not just the stride.

## 6. Population model (trainer built in v97, no model yet)

`TreeWalkEstimator` evaluates gradient-boosted quantile trees from a JSON file (`QuantileWalkModel`, version 1): three targets (optimistic, expected, conservative), each the natural log of (actual / baseline expected) at one quantile, so the model corrects the baseline. Features are chosen from a fixed list (`WALK_FEATURES`). Splits go left when the value is at most the threshold (LightGBM's rule) and right for a missing value. `parseWalkModel` refuses a file whose child indexes do not point later in the list (so no tree can loop), whose feature indexes are out of range, or whose numbers are not finite.

**The trainer exists (section 11); there is still no model and no training data.** Training needs real walks with their baseline estimates. Sources, none chosen: the owner's own logged walks (a few hundred needed before a tree beats a plain factor), public data, or an opt-in contribution path (which implies a small server, `docs/architecture-plan.md` section 8; deferred with M6). The trainer and the ONNX export named in the plan are not written. Plain TypeScript evaluation was chosen first because it adds no dependency and runs in JavaScriptCore on the iPhone.

## 7. Privacy

The log is a list of ratios: no positions, no times of day, no places. It is stored on the device through the storage seam and nothing in this code sends it anywhere. `WalkObservation` has an optional `atMs` that the recorder does not set.

## 8. How the web app uses it (v68)

- **The switch is off until ticked** (owner's decision, 8 December). The learned pace is applied to new plans whenever there is a log, whether or not the switch is on; the switch only controls whether new walks are learned.
- Learning happens only while "Follow this journey" is running on the **real device position**. The "Test without travelling" pretend position and time never teach anything.
- Each walking leg of 100 m or more (straight line) is watched. The first and last legs are planned against `referenceWalk`, legs between two vehicles against `referenceTransferWalk`, the same split the engine uses.
- The worker rebuilds the engine when the number of learned walks changes (about 0.1 s). Results already on screen are not re-planned.
- "Forget my pace" clears the log after a confirmation.
- Walk outcomes are saved one at a time, so two finishing together cannot overwrite each other.

## 9. Not built, in the order they would be done

1. Browser check of section 8 (`scripts/pending-tests.sh`, "Walking pace"). Until it is run, treat the web wiring as unverified.
2. ~~The same on the iPhone through the bridge.~~ Built in v97 (section 10); the Swift is not compiled and nothing has run on a phone.
3. ~~Record which model a log was made with, and clear it when the model changes (section 4).~~ Built in v75.
4. ~~A model trainer~~ and the held-out check: built in v97 (section 11). Still to do: real walks to train on (open question Q35), then a model file, then bundling it into the web app and the iPhone app.

## 10. The iPhone app (v97)

The iPhone app uses the same engine code through the bridge (`packages/bridge/src/index.ts`), so the pace, the sentence and the learning rules are the web app's, not a copy. Swift keeps only the log file and the switch.

- **Bridge calls:** `paceLoad {state?}` (checks a saved log; anything unusable, or made against a population model that is not in use, gives an empty log; rebuilds the engine with the pace), `paceView`, `paceReset`, `paceWatchStart {index, learn}` (times the walking legs of a journey of the latest plan, 100 m or more; does nothing when `learn` is false), `paceWatchFeed {lat, lon, accuracyM?, tSec | nowMs}` (one real fix; replies with what was learned, the reasons for walks not used, and the new log when it changed), `paceWatchStop`. The planned time of each watched walk comes from the reference estimators under the personal pace, as in section 8.
- **The engine is rebuilt only when the number of learned walks changes.** The plan on screen is not re-planned; the next plan uses the new pace. `loadTimetable` also builds the engine with the saved pace.
- **Swift:** `PaceStore.swift` saves the log as `walk-pace.json` in Application Support (written atomically; never leaves the phone) and the switch in `UserDefaults` (off by default). `PlannerModel` loads the log after the timetable, starts the watches when "Follow this journey" opens, feeds only real device fixes (the pretend position and time are never fed), and saves when the log changes. `SettingsView` has "Learn my walking pace", the pace sentence and "Forget my pace" (asks first).
- **Tests:** the bridge test covers off, on, learning from a walk at half the planned speed, saving and reloading in a second bridge, garbage logs and reset, in Node and in the bare JavaScript context. `PaceTests.swift` covers decoding, the file round trip and the switch default; it has not been compiled.
- **Not checked:** the Swift builds and runs; a real walk with a real phone; whether JavaScriptCore keeps the log's numbers exactly through JSON (it should; the tests only show Node and a bare V8 context).

## 11. The population model trainer (v97)

`packages/engine/src/walktrain.ts` trains the file section 6 describes; `tools/bench/src/train-walk-model.ts` is the command (`npm run train-walk-model -- walks.json model.json`). It runs on a computer, never on a phone. Plain TypeScript, no dependency, the same result for the same walks and seed.

- **What it learns:** the natural log of (actual time / baseline expected time) at the 10th, 50th and 90th percentile, from `logStraightM`, `baselineExpectedSec` and the start and end coordinates by default. Trees are grown on the sign of the pinball-loss gradient, and each leaf holds the quantile of the residuals that reach it. `walkFeatureRow` builds a walk's inputs for both training and the app, so the two cannot disagree.
- **The check that matters:** 25% of walks are held back (a fixed shuffle). The model is written **only** if, on those walks, it improves the mean pinball loss against the baseline's own expected, optimistic and conservative times by at least 3%, and the share of walks quicker than its optimistic and conservative times is within 8 points of 10% and 90%. Otherwise the command prints why, writes nothing and exits with 1.
- **Too few walks is refused:** fewer than 200 usable walks (a walk the baseline puts at zero, with no distance or with a non-positive time, is dropped). Under that, a plain pace factor does as well.
- **Input file:** a list of `{ fromLat, fromLon, toLat, toLon, actualSec }`.
- **Tests:** `packages/engine/test/walktrain.test.ts` builds a made-up world (short walks 25% slower than the baseline says, long ones 12% quicker, wider spread for short walks). The trainer finds it, beats the baseline on held-out walks, its file passes `parseWalkModel`, and `TreeWalkEstimator` then predicts the pattern. It also tests refusal on too few walks, repeatability, and that a model tested against a world where its pattern is wrong does not pass.
- **Not checked:** any real walk. The made-up world is built by the same assumptions the trainer makes, so it shows the code works, not that real walks have a pattern a tree can find.
- **There is no real data path yet (open question Q35).** The app's personal log keeps one number per walk and no places, by design (section 7), so it cannot feed this. Nothing is collected until the owner decides.
- **Using a model later:** a trained file is read by `parseWalkModel`, `walkModelId` gives the log a new model id and `loadCalibrationChecked` clears a personal log made against another model (section 4). Neither app bundles a model file yet.

