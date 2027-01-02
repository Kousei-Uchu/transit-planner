# Marine navigation (later mode)

Status: **specification only (8 December 2026).** Owner idea, 7 and 8 December: smart marine navigation using TfNSW's maritime data, and, as an additional note, "a situationally-aware smoothed A* with live recalculation". Not built, and not to be built before the road and cycling work is scheduled.

## 1. Safety statement (belongs in the app, not only here)

This would be a planning and awareness aid, **not a certified navigation system**. Water depth, hazards and rules change, and the data below is incomplete. The app must say that a skipper still needs current official charts, and must never present a route as safe. Any "keep clear" or "shallow" advice is a warning with its data source and date, never an assurance.

**v189:** the shallow water layer is now used for depth (areas under about 2 m are closed), with OpenStreetMap for land and water. Elsewhere depth stays unknown, and there is still no tide source.

## 2. What the TfNSW maritime data is (checked 8 December 2026)

- **Maritime Aid to Navigation**: channel markers, beacons and buoys, public and private, with type, owner, position accuracy and a symbol number. Formats: CSV, GeoJSON, JSON, KML, shapefile. The dataset's own documentation (v2.1, November 2025) says refreshed weekly.
- **The Maritime API was decommissioned on 18 November 2025** (stated in the same document). Older pages still show the API address, so do not build on it. Use the downloadable files. That fits the no-backend rule: a scheduled GitHub Action fetches the files and publishes a compact extract to a release, the same pattern as the nightly timetable (`.github/workflows/nightly-timetable.yml`).
- **Boating maps for NSW waterways** exist as an open-data listing, which describes restricted waters, navigation aids, restricted activities, cautions and facilities. It is a link to maps (PDF style), not a data layer. Turning them into usable polygons would be manual or need another source. *Not checked for a machine-readable version.*
- **Not found:** water depth (bathymetry) and tide data in the TfNSW datasets. A router that avoids shallow water cannot be honest without depth. Candidate sources (national hydrographic or seabed mapping, Bureau of Meteorology tide and wind) are **unverified**, including licences. This is the biggest open question.
- Already in this project: Sydney Ferries realtime vehicle positions (`docs/vehicle-features.md`, `docs/live-delays.md`). Useful as a live "traffic" layer.

## 3. The owner's idea: situationally-aware smoothed A* with live recalculation

Reading it as three parts:

**3.1 A\* over a water graph.** Nodes and edges on navigable water. Two usual choices: a grid or navigation mesh of water cells, or a visibility graph around obstacles. A grid gives zigzag paths, which is why smoothing is wanted. Any-angle variants of A* (for example Theta*) avoid zigzag at the search stage and are an alternative to smoothing afterwards; to compare on a test harbour.

**3.2 Smoothing.** After the search:
- Remove unneeded waypoints by checking line of sight against hazards ("string pulling").
- Round turns to a turning radius suited to the vessel, then **re-check clearance** on the rounded path. Smoothing must never cut a corner the search had avoided.
- Keep a safety margin as a setting (metres off hazards, based on position accuracy and vessel size).

**3.3 Situational awareness as time-varying costs.** The edge cost is not fixed. Layers that raise or lower cost, each with a source and age shown:
- Depth against vessel draft and tide height (hard block when insufficient).
- Channel markers: stay in the marked channel where one exists; port and starboard sense from the marker types.
- Restricted areas and speed zones (hard or soft, from polygons).
- Ferry and commercial traffic (live positions, predicted forward a short time; keep clear of ferry tracks and wharves).
- Wind and current against vessel speed and comfort (setting).
- The vessel profile: draft, air draft (bridges), cruising speed, fuel range.

**3.4 Live recalculation.** Triggers: cross-track error beyond a threshold, a new hazard or closure, tide change making a section too shallow, a vessel approaching. Methods:
- Re-run the search from the current position with the new costs (simplest).
- Incremental search algorithms built for changing costs (D* Lite, LPA*) re-use the earlier work. Worth it only if reruns are too slow on the iPhone; measure first.
- **Hysteresis**: do not flip between two nearly equal routes. A new route must beat the current one by a margin before it is offered, and it is offered, never switched automatically, as with the rest of the app.
- Position: use course over ground and speed from the phone. Dead reckoning for short outages. State the accuracy.

## 4. Guidance style

Same principles as the other modes, with marine terms: "Turn to starboard at the next green beacon", "Keep the red marker on your left", bearings and distances in nautical units as an option. Time to the next waypoint is always given. Lights and marks are the landmarks.

## 4b. Decided (Q9, owner, 8 December 2026)

Powerboat first. The user enters the boat (vehicle type, motor power values and so on), and the cost model uses it. *Assistant's proposal for the boat profile, owner to trim: boat type (runabout, cabin cruiser, RIB, jet ski), length, motor power (kW or hp), cruising speed, fuel use per hour, draught (needed for depth), and beam and height if bridges matter.* Sailing (wind, tacking) is an "extras" feature, X9.

## 4c. Built in v151 (logic only)

`packages/app-core/src/marine.ts`: the boat profile, trip time, fuel and range, A* over a water grid with a safety margin and a depth block, string-pulling that re-checks clearance, the hysteresis rule, and guidance wording. Proposed defaults, all untried: 50 m margin, 0.5 m under the keel, 10 percent to offer a new route, rule of thirds for range. Not built: any real chart or depth data, tides, markers, restricted areas, ferry traffic, turning-radius rounding, a screen.

## 4d. Built in v152 (logic only)

Soft and hard layers in `marine.ts`: no-go areas (hard, with the margin), speed zones (a limit in knots, so the search minimises time), caution areas (3 times the cost, proposed), a typed tide height added to depths (warned as entered by hand), and predicted traffic (a vessel's heading and speed projected 3 minutes ahead, kept 150 m clear at 4 times the cost, proposed). Every warning names the area, its source and its date. String-pulling will not cut through any soft layer. Not built: reading real area or tide data, markers and channels, turning-radius rounding, a screen.

## 4e. Built in v153 (logic only)

Lateral marks (red to port and green to starboard going inbound, reversed outbound; Australian convention, to be checked against the TfNSW symbol numbers) with advice lines and wrong-side warnings; isolated danger marks as a 100 m no-go circle (proposed); corner rounding to a turning radius proposed as three boat lengths (at least 10 m), kept sharp where the arc would touch blocked water; cross-track distance; and `routeStillValid`, which re-checks the rest of a route against a new area, a lower tide or predicted traffic. A new route is offered, never switched to. Not built: reading real marker data, live position handling, a screen.

## 4f. Sailing built in v154 (X9, logic only)

`packages/app-core/src/sailing.ts`: hull speed from waterline length (1.34 times the square root of the length in feet), a proposed polar (fraction of hull speed by true wind angle, stretched to the boat's close-hauled angle, scaled by wind up to a 15 knot reference, then flat), the fastest plan to a mark as a direct course or two legs (a tack, or a gybe downwind at a best-run angle of 150 degrees), a time penalty per turn (10 seconds, proposed), sail or motor, and a check that the legs stay in clear water under the motor planner's margin, depth and no-go rules. Tacking around land on the grid was added in v155 (`planSailOnGrid`: sixteen headings, polar speed at each, a penalty when the wind changes sides, land and margin from the motor planner). Not built: a polar from a real boat, gusts, shifts, current, wind data, a screen.

**v199:** a screen on both platforms (Sail on the boat screen), with `sailRoute.ts`: the direct course or one tack if clear, else a search round land on a 40 m grid, with a wider second window. The wind is typed. No live guidance; navigation marks are not considered.

## 4g. Live position built in v156 (logic only)

`packages/app-core/src/marineSession.ts`: a stream of position fixes (position, accuracy in metres, course and speed over ground) becomes progress along the planned route. A fix older than 5 seconds is projected along its course and speed (accuracy widened by a tenth of the distance run plus 2 m a second) and flagged as estimated; after 60 seconds the position is declared lost and no longer guessed. Reports the current leg, cross-track distance, distance and time remaining (at the speed over ground, or the cruising speed when stopped), arrival (within 30 m or the accuracy, whichever is larger), an instruction in marine terms when a waypoint is within 300 m or a minute, and an off-route flag beyond 100 m or twice the accuracy. Poor accuracy over 50 m is always stated. It never switches route itself. All figures are proposed. Not built: reading the phone's location, speech, a screen.

## 5. Open questions

1. A depth and tide source with a licence that allows use in an app.
2. A machine-readable restricted-areas source (boating map data).
3. ~~Which boats first~~ Answered: powerboat first, entered by the user; sailing later (X9). Kayaks not decided.
4. Regulatory comfort with the safety statement above, and whether to keep this private.

## Navigation marks (v193)

`packages/app-core/src/waterMarks.ts`, applied by `build-watergrid`. Lateral marks follow IALA region A. A mark's side comes from a partner of the other colour within 150 m, otherwise from the direction in which the distance over water from the sea grows (the two agreed on 199 of 254 paired marks, so lone marks are the weaker case). Red and green recorded on one spot get no line. Crossing a wrong side costs 25 times as much (proposed) and is warned about, never forbidden. Cells within 60 m of a lateral mark, and lines between marks up to 400 m apart, are open even where mapped shallow (proposed): a real safety trade-off, shown as a warning on any route that uses one.

**v204:** sail planning applies the navigation marks' wrong sides, and says when a route follows a marked channel through shallow water.
