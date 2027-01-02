# Road and cycling navigation (later modes)

Status: **wording (M10a, v138) lane advice logic (M10b, v139) licence rules (M10c, v140) the live hazard reader (M10d, v141) and driving preference costs (M10e, v142) built; the rest is specification only.** On 8 December 2026 the owner asked for these to be written down and not built at that time; road work started with M10a on 14 December in roadmap order. Also in the later list: boating (`docs/marine-navigation.md`), rideshares and possibly flights (section 9), and music timing (`docs/music-sync.md`, last).

This needs a road graph, which the project does not have yet. Everything below is a design, and sources marked *unverified* have not been checked.

## 1. Modes

- Driving (car), and driving then walking (park and walk, section 7).
- Cycling: same graph machinery with a bike profile. Designed in `docs/cycling.md`; costs built in v145.

## 2. Guidance style

Same principles as walking (`docs/walking-guidance.md`, section 2), with the changes a vehicle needs:

- Never rely on close observation at speed. "Turn left onto X street" is fine on a slow street with a clear sign. On a fast or major road use references that are easy to see from a moving car: "Turn left at the next lights", "Take the exit after next", "Get ready to turn left very shortly".
- Reference ladder for driving: lights and large junctions, then counts ("second exit"), then time ("in about a minute"), then distance, which is mostly for long stretches ("Stay on the motorway for 25 kilometres").
- Warn earlier at higher speed, in time rather than metres (a fixed lead of seconds at the current speed).
- No instruction that needs reading a small sign at speed. Use the signed destination wording (`destination` tags in OSM) only on motorways, where signs are big.

**Built in v138 (M10a), wording only:** `packages/app-core/src/drivingGuidance.ts`. Nothing feeds it from a real road yet (M10h). Proposed values to confirm on the road: warnings 60, 20 and 5 seconds ahead (at least 150, 60 and 20 m), street names up to 50 km/h, manoeuvres within 15 seconds said together.

## 3. Lane awareness and the lane HUD

Wanted: know the turning lanes, blocked lanes and so on, so the guidance can say "enter the far left lane and prepare to exit the motorway". Also a HUD showing which lanes to be in and where each lane goes.

- Data: OSM `lanes`, `turn:lanes`, `change:lanes`, `destination:lanes` (coverage varies, to be measured on Sydney). Blocked lanes need live data (section 5).
- **Foresight rule (owner's requirement):** do not tell the driver to enter a turn lane for a turn before the one they need. For each manoeuvre the planner looks at the next several manoeuvres and the gaps between them. A lane is only suggested when it serves the next required manoeuvre and the one after it where they are close together. If the gap to the next turn is under a threshold, the lane advice is for the later turn ("Stay in the right two lanes, you turn right again shortly").
- The HUD shows the lanes at the next decision point with arrows, the recommended lanes highlighted and the lanes to avoid dimmed. It is drawn from the same lane model, never from a picture.
- Missing lane data: say nothing about lanes rather than guess, and use the junction, time and count references.

**Built in v139 (M10b), logic only:** `packages/app-core/src/laneGuidance.ts` (lane model, HUD roles, foresight rule, words). No screen, road data or closure source yet. Proposed: a turn "follows closely" within 30 seconds at the current speed, and at least 300 m. Lanes are chosen by side, because OSM does not say which lane continues into which.

## 4. Licence types and their limits

The planner takes a licence profile and applies it as **hard rules**. NSW rules read from the NSW Government pages on 8 December 2026 (pages updated 10 November 2026); other states and overseas visitors were **not** researched.

| Licence | Speed limit that applies | Other conditions that affect routing or the app |
|---|---|---|
| Learner (L) | never above 90 km/h | supervisor beside the driver; no phone use at all while driving or stopped but not parked, hands-free and speaker included; in Sydney, may not drive in Parramatta Park, Moore Park or Centennial Park; cars only, no towing |
| Red P (P1) | never above 90 km/h | no phone use, hands-free and speaker included; no high-performance vehicle; under 25: no more than one passenger under 21 between 11 pm and 5 am (exemptions exist); only the transmission type of the test car; trailers up to 250 kg unloaded |
| Green P (P2) | never above 100 km/h | no phone use, hands-free and speaker included; no high-performance vehicle |
| Full | normal limits | none of the above |
| International | **not researched** | rules depend on the licence and the visit; to look up before offering this profile |

**Built in v140 (M10c), logic only:** `packages/app-core/src/licence.ts`. No screen or road engine uses it yet; the learner park outlines still need a source.

How the profile feeds the planner:

- **Speed cap:** the travel-time model uses the lower of the posted limit and the licence cap on every road. On a 110 km/h motorway a Red P driver's route time is computed at 90.
- **Banned places:** the park exclusions for Learners are hard no-go areas (to be drawn from a polygon list that must be sourced).
- **Warnings, not routing:** passenger and night rules are shown as reminders when the trip time and the stated passengers could break them.
- **Decided (Q8, owner, 8 December 2026):** the driving mode is available to Learner and Provisional profiles. It shows a **legal disclaimer** that the app is not to be used by the driver while on L or P plates, only by a passenger, and that the app and its developers and maintainers accept no responsibility or liability for any repercussions of improper use. The licence limits in the table (speed caps, banned places, reminders) are applied exactly as for any other driver. *Assistant's proposals, to confirm: show the disclaimer every time driving mode starts on an L or P profile and require a tap to accept; keep the no-touch-while-moving design; have the disclaimer wording read by a lawyer before the app goes public, since a disclaimer informs but may not remove legal exposure (private use for now).*
- **The phone rule matters for the product itself.** The pages say no phone use at all while driving, including hands-free. They do not say whether turn-by-turn navigation on a mounted phone counts. Check the current NSW rule on navigation use before shipping any driving mode to Learners or Ps; until then the app should not demand touch input while moving and should say this plainly.
- Everything about licences is the traveller's own entry. The app does not check a licence. Penalties and rules change, so the table is data with a date, not code, and shows its "checked on" date in the app.
- Only the NSW pages above were read. The vehicle lists ("high-performance", prohibited vehicles) are on a separate NSW page and not read.

## 5. Traffic awareness and prediction

Wanted: traffic awareness and predictions, "immaculate".

- **TfNSW Open Data checked on 8 December 2026 (the owner asked):** (a) *Historical Traffic API*: historical NSW **incidents** for the last three months, not road speeds; (b) *NSW Roads Traffic Volume Counts API*: hourly vehicle **counts** at permanent and sample stations from 2006, no speed mentioned; (c) *Live Traffic Hazards*: **real-time** hazards, incidents and roadworks, as GeoJSON-style feeds. Licences and key requirements were not stated on the pages read. So real-time hazards are available, history of incidents and traffic volumes are available, but **per-road historical speeds were not found** (stations are few, so they cannot cover every road). Volume counts could still hint at busy periods. Option 2 (learning from the traveller's own trips) stays the route to speeds.
- **Live incidents and hazards:** TfNSW publishes Live Traffic data (hazards, incidents, closures). *Endpoints and licence unverified; add to `docs/tfnsw-data-sources.md` when checked.* Same cache-proxy pattern as delays (key stays on the proxy).
- **Predictions:** a free source of historical speeds per road and time of day has not been found. Honest options, in order of cost:
  1. Posted speed and signal delay only (baseline, no prediction).
  2. Learn typical speeds **from the traveller's own trips** on the device (private, free, slow to become useful).
  3. A published historical dataset if one exists (*not found yet*), or a paid provider (against the free, no-backend goals).
  Whatever is chosen, an ETA must state which of these it is based on. "Immaculate" cannot be promised from baseline data; that gap is a finding to report back.
- **Blocked lanes and closures** feed lane advice (section 3) only when the source says which lane.
- **Live recalculation:** same approach as walking (`replanQueryFor`): never switch routes automatically; offer the change with the time saved.

**Built in v141 (M10d), logic only:** `packages/app-core/src/trafficHazards.ts`, format from the Live Traffic NSW developer guide v1.9 (hazard files under `api.transport.nsw.gov.au/v1/live/hazards/`; the guide is marked for non-commercial reproduction). `npm run check-hazards` reads the real feed; not yet run. Speed predictions are not built.

**TfNSW "Road and Speed Data" (owner, 14 December; https://opendata.transport.nsw.gov.au/data/dataset/road-and-speed-data).** Replaces the 8 December finding that per-road historical speeds were not found. Historic Roads Travel Time Data (TTDS): positions from commercial vehicles with time, bearing, speed and limit, for four weeks of 2016 and September to October 2017; old, and commercial vehicles may be slower than cars. Also: Speed Zones (with a school zone subset), Traffic Lights Location, NSW Clearways, toll data. Downloads need a login. File formats not yet seen.

## 6. Driving preferences (avoid list)

A profile of toggles and weights. Each is either **avoid if possible** (extra cost) or **never** (hard).

- Motorways; toll roads (see M10i, `docs/trip-cost-comparison.md`: the route also shows its toll cost, and avoiding tolls is shown as a cost against time); unsealed or gravel roads.
- Roundabouts: avoid any; avoid those with more than N exits; avoid multi-lane roundabouts; avoid uncontrolled ones (no signals).
- Complicated intersections and roads (a computed score: legs, lanes to cross, merges, number of decisions per kilometre).
- Busy uncontrolled intersections (needs a traffic-volume source; unverified which).
- School zones (need a source; OSM coverage is unreliable, so a TfNSW dataset would be better, *unverified*; also time-of-day dependent).
- User-specified roads and areas to avoid, and (later) roads to prefer.
- Any user-defined rule as `tag matches -> cost or ban`.

Each feature needs a tag or dataset behind it. Where there is none, the toggle must say "not available" rather than silently do nothing.

**Complicated intersections (owner, 14 December: calculated from the road graph data of the intersection), v143:** `junctionComplexity`; weights and the threshold of 5 are proposed.

**Built in v142 (M10e), logic only:** `packages/app-core/src/drivingPrefs.ts`. Proposed: "avoid" counts time 3 times over, or adds 60 s for a roundabout; a missing tag is not held against a road. Avoided areas and preferred streets added in v150 (`roadGraph.ts` options). Not built: choosing areas on a map, preferred roads by class, any screen.

## 7. Park and walk

Option on a car trip: choose a nearby parking location, drive there, walk the rest.

1. Find parking near the destination (and optionally near a station: park and ride).
2. Show each with price, distance to the destination, opening hours and availability if known. **Decided (Q11, owner, 8 December 2026):** deep links for now, no price scraping; and the owner wants Park&Ride occupancy and information. TfNSW *Car Park API* (checked 8 December 2026): real-time and historical occupancy for Transport Park&Ride car parks (also real-time for Sydney Metro Northwest stations Tallawong, Bella Vista, Hills Showground, Cherrybrook and Kellyville), with occupancy by type; the page says more car parks will be added later. Update rate, licence and key were not stated on the page read. The traveller picks; nothing is chosen for them.
3. Offer booking links where the operator has one (deep links only; no payments in the app).
4. Plan drive to the car park, then the walk (the transit planner's walking engine) to the destination.

Sources, all *unverified*: TfNSW Park&Ride car park data (occupancy for station car parks), council and private operator pages for prices (likely scraping or manual curation, which is fragile and needs a licence check), booking sites for links. Price accuracy is the weak point, so every price shows its source and "checked" time. Weigh scope before building.

**Built in v144 (M10f), logic only:** `packages/app-core/src/parking.ts`. Park&Ride car parks are at stations, so they serve park and ride more than parking at a destination. Proposed for the latter: other car parks from OpenStreetMap, price shown as not known, with the road graph (M10h).

## 8. Engine and data

- A road graph with turn restrictions and lanes from OSM; time-dependent A* or contraction hierarchies. Sydney first, as with the walking graph (`docs/walking-graph.md`). Size and speed on an iPhone 11 are unknown; the walking graph for a small inner-city box was 6 MB, and a road graph with lane data for greater Sydney will be much larger. To measure before committing.
- Turn restrictions, one-ways, speed limits and signals are all in OSM; coverage and correctness to be compared against a real driving route.
- **Built in v146 (M10h), first slice, logic only:** `packages/app-core/src/roadGraph.ts` builds a directed graph from OSM nodes and ways for driving or cycling and finds the least-cost route (Dijkstra). Driving cost comes from `drivingPrefs.ts`, cycling cost from `cycling.ts`. Default speeds by road class are proposed (100, 80, 60, 60, 50, 50, 50, 20, 10 km/h from motorway down to living street). Turn restrictions added in v148 (single via node; the from way must end at it; no via ways or timed rules). Light waits (flat 15 s, proposed), licence caps and tolled distance added in v149. Not built: lights by phase, lanes per turn, tiles, any real-data run or size and speed measure, and a screen. The graph splits every way at every node, which will be larger than it needs to be; that is to be measured before it is changed.
- No hosted router. If the graph is too big for the device, the fallback is regional tiles downloaded on demand from the project's release assets.

## 9. Rideshares and flights (ideas only)

- Rideshares: open question. Operators' APIs are partner-only as far as is known (*unverified*); the likely version is a deep link to the operator's app with the pickup and drop-off filled in, plus a time and cost comparison only if a public estimate exists.
- Flights: the owner said "maybe even flights later". Nothing researched. Park it.

**Built in v200 (M10f, iPhone only):** drive to a car park near the destination and walk. Up to four car parks within 1.2 km, 3 minutes to park (all proposed, untried). OpenStreetMap car parks marked private, permit or customers only are left out, as is kerbside parking. Not built: prices, booking links, hours, the web version. Walking guidance from the car park was added in v201.

**Web (v202):** `drive.html` plans a drive and drive then walk with the same bridge calls as the iPhone. No guidance on the web.

**v203:** areas to avoid (150 m, 300 m or 1 km on iPhone; 300 m on web; "avoid" or "never") and streets to prefer have screens.
