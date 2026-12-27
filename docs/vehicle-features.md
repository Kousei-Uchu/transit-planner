# Vehicle view and vehicle notes (spec, M5a)

Added 7 December 2026 (v28) at the owner's request. **Specification only: no code yet.** Evidence is marked as in
`docs/tfnsw-data-sources.md`: Confirmed (portal or documentation read), Secondary (forum or third party), Unverified.
Nothing here has been run against a real feed.

## 1. What the owner asked for

For the vehicles on a planned trip, the app should let the traveller:

1. See **live vehicle positions** on the map.
2. See **vehicle data**: occupancy, and which vehicle it is.
3. See **vehicle information**. For trains that means the **car types in order** (which end is the driver's cab, which car is
   the motor car, and so on), and where the **quiet space, toilets and luggage space** are.
4. **Save notes** on individual vehicles, carriages, sets and models, and see them again when that vehicle turns up on a trip.

"And so on and so forth": the design below is meant to take more fields later without a rewrite.

## 2. What Transport for NSW publishes

### 2.1 Live positions (GTFS-Realtime `VehiclePosition`)

Paths are in `docs/tfnsw-data-sources.md` section 4: Sydney Trains, Metro and Inner West Light Rail (v2); buses, NSW TrainLink,
Sydney Ferries and CBD and South East Light Rail (v1). The per-vehicle fields are the standard ones: trip descriptor (trip id,
start date), position (latitude, longitude, bearing, speed), timestamp, current stop, vehicle descriptor (id, label) and
`occupancy_status` (Confirmed, GTFS-Realtime specification and the Sydney Trains technical document, where it is marked required).

- Sydney Trains positions come from signalling and **only change when a train moves between signal sections**, so a train
  standing still or between signals looks frozen (Secondary, forum). The app must show the age of the position and never draw a
  smooth animation that implies precision the data does not have.
- Buses and ferries report GPS positions (Unverified: update rate and coverage per operator).

### 2.2 Carriages, toilets, quiet and luggage (TfNSW extension 1007)

TfNSW's own extension to GTFS-Realtime (proto file on the open data portal, login needed; remove the trailing `.txt`).
Read from the technical documentation and proto text found by search (Confirmed on the field list; not yet decoded from a live feed):

- `VehiclePosition.consist` (extension number 1007): one **`CarriageDescriptor`** per carriage with
  `name` (an identifier customers can see, optional), `position_in_consist` (required, 1-based), `occupancy_status` (per carriage),
  `quiet_carriage` (bool), `toilet` (`NONE`, `NORMAL`, `ACCESSIBLE`), `luggage_rack` (bool) and `departure_occupancy_status`.
  The proto's own comment says the position "helps passengers locate special purpose carriages".
- `VehicleDescriptor.tfnsw_vehicle_descriptor` (1007): a TfNSW vehicle descriptor. From memory it holds air conditioning,
  wheelchair accessibility, a vehicle model string, "performing prior trip" and special vehicle attributes. **Unverified:** read
  the real proto before relying on any field name.
- `Position.track_direction` (1007): `UP` or `DOWN`. Needed to tell which end of the consist is the front (see 4.2).
- `TripUpdate` can carry `carriage_seq_predictive_occupancy` (predictive per-carriage occupancy at later stops, 1007). Whether it is
  populated is Unverified.
- The Sydney Trains technical document (v3.6) shows example output with eight carriages per train and `MANY_SEATS_AVAILABLE`.
  Newcastle Light Rail has its own carriage proto and always reports one car, no quiet carriage, no toilet, luggage rack true.

**Unknowns that decide how much of this works** (answered only by calling the feed; see 8):

- Which modes fill `consist` (Sydney Trains? Metro? NSW TrainLink intercity?) and which fields are really populated.
- What `name` holds (a car number? a set number?) and whether it is the same text as on the vehicle body.
- Whether `position_in_consist` 1 is the leading car in the direction of travel or a fixed end of the set.
- Whether per-carriage `quiet_carriage`, `toilet` and `luggage_rack` come from the live feed or are static per set type.

### 2.3 What is NOT published

- **Car types** (driving trailer, motor car, trailer; cab ends; which car has the pantograph or the accessible space) are not
  in any feed read so far. They come from a **curated fleet reference** the app ships (section 5). The same goes for
  seat layout, door counts and bike or wheelchair spaces beyond what the feed flags.
- A **set number** that a spotter would recognise (T 45, A 12) may or may not be in `vehicle.label` or the carriage `name`
  (Unverified).
- No history: the feeds give "now". Anything about the past (what the vehicle did yesterday) needs the notes below or a
  separate historical dataset (TfNSW has a historical GTFS and GTFS-Realtime archive, Confirmed on the portal list; not used).

## 3. Features and how they behave

**3.1 Live position of my vehicle.** For each transit leg of the selected journey, a marker on the map at the vehicle's reported
position, with the age of the fix ("12 s ago", "last moved 4 min ago" for trains). The marker is tied to the leg by trip id (the
same matching that live delays use; Complete-bundle trip ids do not match, per-mode bundles do). Before boarding it answers
"where is my train"; while on board it answers "how many stops left". Positions are never used to change the search.

**3.2 Occupancy.** Whole-vehicle occupancy as the feed's levels (`EMPTY` to `FULL`, plus "no data"), shown in words and an icon,
not as a made-up percentage. For trains with a consist, a **row of carriage boxes** in order, each coloured by its occupancy, so
"board car 6, it is empty" is possible. Predictive occupancy for later stops is shown only if the feed provides it.

**3.3 Train layout.** The consist drawn end to end with a direction-of-travel arrow:

- Each car labelled with its position and, where known, its **type** (for example "driving trailer, cab", "motor", "trailer") from
  the fleet reference.
- Icons for **quiet carriage, toilet (accessible or not), luggage rack**, from the feed when the feed fills them, otherwise from the
  fleet reference for that set type, with the source shown ("from the feed" / "from the set type").
- Door and platform information is out of scope (not published).

Where the orientation of the set cannot be established (section 4.2) the layout is shown without a front, with a note, rather
than guessing.

**3.4 Other vehicles.** Buses, ferries and light rail show position and occupancy (whole vehicle only), vehicle model and
accessibility flags where present (air conditioning, wheelchair access), and the same notes. No carriage view.

**3.5 Notes.** Free text plus tags, attached to one of:

| Scope | Key | Example |
|---|---|---|
| Vehicle | vehicle id or label (a bus fleet number, a ferry name) | "driver announces every stop" |
| Set | set number (T 45, A 12) | "air con weak, avoid car 4" |
| Carriage | set number + car position or car name | "loose seat" |
| Model | vehicle model string or fleet class | "Waratah: car 2 has the best seats" |
| Route | route id | "this line is slow after 17:00" |
| Stop | stop id (station or platform) | "lift is far from the front cars" |

**Stop and route notes are separate from vehicle notes** (owner's decision, 7 December 2026): they live in their own scopes, are
listed and searched separately, and are shown on a journey when the trip boards, alights or runs on that stop or route. A vehicle
note is never copied to a stop or route. The vehicle feature set (positions, occupancy, layout) is **vehicles only**; stops and
routes get notes and nothing else.

When a trip's vehicle appears, matching notes are shown on the journey card ("2 notes") and in the vehicle panel, most specific
scope first. A note can be added from the vehicle panel while the vehicle is on screen (one tap), or later from a list.
Notes can be searched, edited, deleted and exported. **A note is only ever the traveller's own words**; the app never writes
into it. Optional per note: a 1 to 5 star rating and a "seen on" date and route, filled in automatically from the trip the note
was added from.

## 4. Design

### 4.1 Data flow and the proxy

Same shape as live delays (`docs/live-delays.md`): phones never call TfNSW. The Vercel function grows a **third endpoint**,
`/api/vehicles`, that decodes the vehicle position feeds, caches each 15 s (like delays), and returns **only the vehicles for
the trip ids the app asks about**. As with delays, the request carries trip ids and modes and nothing about the traveller, and
no notes ever leave the device.

- **Quota.** One extra feed per mode polled every 15 s is about 5,760 calls a day each; with delays that is two calls per mode.
  With Sydney Trains, Metro, buses, ferries and light rail that is the main use of the 60,000-a-day key and must be counted
  before shipping (see 8). Lengthen the cache to 30 s for modes with no per-carriage data, and fetch a mode only when a journey
  in it is on screen.
- **Decoding.** The proxy's inline protobuf schema (`apps/proxy/src/decode.ts`) must gain the 1007 extensions. As for delays, the
  field numbers must be checked against a fixture written with an official proto build, not copied from this document.
- **Response** (sketch, `packages/realtime/src/vehicles.ts`):

```ts
interface LiveVehicle {
  tripId: string;
  mode: TransitMode;
  vehicleId?: string;            // vehicle.id
  label?: string;                // vehicle.label (a set number if TfNSW puts it there: Unverified)
  model?: string;                // tfnsw_vehicle_descriptor model string
  position?: { lat: number; lon: number; bearing?: number; speedMps?: number; trackDirection?: 'up' | 'down' };
  positionAgeSec: number;        // now minus the feed timestamp, so the UI can say "last moved"
  currentStopId?: string;
  occupancy?: OccupancyLevel;    // whole vehicle
  accessibility?: { wheelchair?: boolean; airConditioned?: boolean };
  consist?: Carriage[];          // trains only, in position_in_consist order
}
interface Carriage {
  position: number;              // position_in_consist, 1-based
  name?: string;                 // carriage name from the feed
  occupancy?: OccupancyLevel;
  quiet?: boolean;
  toilet?: 'none' | 'normal' | 'accessible';
  luggage?: boolean;
}
```

### 4.2 Which end is the front

The feed gives `position_in_consist` and, for the vehicle, `track_direction` (up or down). The fleet reference says which end of a
set type has the cab and the car order by position. Whether position 1 is the front in the direction of travel is **unknown**.
Plan: `check-vehicles` (section 8) prints, for a train whose direction is clear from its stops, the consist order next to the
bearing and `track_direction`, and the owner confirms it against a train seen from a platform. Until confirmed the layout view
says "direction of the set not confirmed" and draws no front.

### 4.3 Fleet reference (curated, shipped with the app)

A hand-built, **sourced** table, `packages/vehicles/fleet/*.json`, keyed by whatever the feed turns out to give (vehicle model
string, or set type prefix). Each entry: class name, operator, car count, car types in order with cab ends, per-car facilities
(toilet, accessible toilet, luggage, quiet-carriage conventions, bike or wheelchair spaces), and a source link. Examples of
classes to cover first: Sydney Trains sets, Sydney Metro, intercity sets, and the Inner West and CBD light rail fleets.
**No entry is written from memory**: each is filled from a published TfNSW or operator fleet page, with the page named, because a
wrong "car 4 has the toilet" is worse than none. Gaps are shown as "no fleet details for this set type".

### 4.4 Notes storage

On device only, consistent with "no hosted backend":

- Web: IndexedDB (`transit-notes`). iPhone: the app's local storage (AsyncStorage or SQLite; decided when M2 resumes).
- Record: `{ id, scope, key, text, tags[], rating?, seenOn?, route?, createdAt, updatedAt }`, plus a `schema` version.
- **Export and import as one JSON file** is the first backup and the only way to move notes between devices; sync through the
  traveller's own cloud folder can come later. The app does not upload notes anywhere.
- Notes are matched on exact keys; set number text is normalised (case, spaces, "T45" = "T 45"). If the feed gives no set
  number, set and carriage notes cannot attach and the panel says so.

### 4.5 Privacy

Position and trip queries reveal what the traveller is riding only to the proxy, as delays already do, and carry no identity. Notes
are private to the device. If a hosted notes or reports store is added later (M6), notes stay private by default and sharing is a
separate, explicit step.

## 5. What cannot be promised

- **Exact carriage layout for every train.** It depends on the feed filling `consist`, and on fleet data that the owner or an
  open dataset has to supply and source.
- **A smooth live marker for trains** (signal-based positions).
- **Per-carriage occupancy for buses, ferries or light rail** (only whole-vehicle occupancy exists, where reported).
- **Knowing a vehicle before boarding** when the feed assigns a physical set late. The panel says "vehicle not assigned yet".

## 6. Where it fits in the plan

New milestone **M5a: vehicle view and notes**, between M4 (fares) and M5 (live navigation), since live navigation will reuse the
position feed. Suggested order:

1. `check-vehicles` script (needs a key; **built in v31, not yet run**): decode the real feeds, report which fields are filled per mode, sample consists,
   `track_direction` against bearing, label and name formats, update rates. Answers every Unverified in 2.2.
2. Proxy `/api/vehicles` plus the 1007 decoder, trains only at first (Sydney Trains, Metro, then intercity), with a fixture test as for delays.
3. Position marker and occupancy on the web journey card (whole vehicle), then the consist row.
4. Notes store, export and import; notes on the journey card. Scopes: vehicle, set, carriage, model first; stop and route scopes use the same store.
5. Fleet reference, class by class, each entry sourced. **v29:** Sydney Trains sets. **v30:** intercity, Metro and car number blocks. Not yet: regional (XPT, Xplorer), light rail.
6. iPhone parity when M2 resumes.

## 7. Tests planned

- Decoder: a fixture written with official bindings containing a consist of eight carriages, per-carriage occupancy, quiet,
  toilet types and luggage; an entry with no consist; a position with no timestamp.
- Matching: a vehicle is matched to a leg by trip id and start date, including a previous-day run (`serviceDayOffset: -1`).
- Age: a stale position is labelled stale, a "last moved" age is computed from the timestamp and not from the poll time.
- Notes: scope precedence (carriage, set, model), key normalisation, export then import is lossless, a deleted note is gone.
- Fleet reference: every entry has a source; an unknown model gives "no fleet details", never a guess.

## 8. Needs real data first (to add to `scripts/pending-tests.sh` when the script exists)

- Which feeds return `consist`, and with which fields set (the unknowns in 2.2).
- Whether position 1 is the front, checked against one train seen from a platform.
- Update rates and the daily call count with the vehicle feeds added to the delay feeds.
- What `label`, `id` and carriage `name` look like, and whether they match anything printed on the vehicle.

## 9. Decisions and open questions

Decided by the owner (7 December 2026):
- **Trains first.** Carriage view, consist and fleet reference are built for trains before any other mode; buses, ferries and light rail
  follow with whole-vehicle position and occupancy only (3.4).
- **Vehicle features apply to vehicles only.** Notes can additionally be attached to **stops** and **routes**, as separate scopes (3.5).

Also decided (owner, 7 December 2026):
- **Manual set entry: yes, as a fallback only.** The owner's observation is that the feed almost always (perhaps always) names the
  set, which is plausible but not yet checked; `check-vehicles` must count how often `label` or the carriage `name` is empty.
  The typed entry exists for the gaps and for correcting a wrong feed value, and is marked "typed by you" wherever it is shown.
- **Fleet reference sources: fan wikis and the Transport for NSW fleet pages.** The official starting point is
  `https://transportnsw.info/travel-info/ways-to-get-around/train/fleet-facilities` (Confirmed, read 7 December 2026), which links to
  "Sydney and Intercity train fleet" (`.../fleet-facilities/sydney-intercity-train-fleet`), the NSW TrainLink Regional train fleet
  (`https://transportnsw.info/regional-travel/travelling-onboard/onboard-regional-trains#our_train_fleet`) and the regional coach fleet.
  The index page itself holds only links; the subpages have not been read yet, so no fleet entry exists yet.
  Rule for the reference: each entry names the page it came from; where a fan wiki and the Transport for NSW page disagree, the
  Transport for NSW page wins and the difference is recorded; an entry that rests on a wiki alone is marked "wiki only".

- **Order inside "trains first": Sydney Trains sets, then Metro, then intercity** (owner, 7 December 2026, "yes").
- **Fleet reference started (v29):** `packages/vehicles`, Sydney Trains sets from the four TfNSW pages read on 7 December 2026 (Waratah,
  Millennium, Tangara, K-set). Figures per car type and the class feature lists are TfNSW's. Findings that shape the design:
  the TfNSW pages give **no car order, no toilet, quiet-carriage or luggage information**, so the layout view cannot get those from the
  reference; they stay "from the feed" or unknown. The Waratah A set car order (D-N-N-T-T-N-N-D) is from Wikipedia only and is marked
  `wiki-only`. Series 2 is recorded without an order because the TfNSW counts do not fit eight-car sets.

- **Fleet reference extended (v30):** intercity (Oscar, Hunter, V-set, Endeavour, Mariyung) and Sydney Metro added, and the owner's suggested
  third-party list (`SamLeatherdale/sydneytrainscarlookup`) used for car number blocks. Findings: the Mariyung page is the only TfNSW page with
  **per-car toilet, quiet, bike and luggage figures**; Oscar, Hunter and Endeavour name the car "with toilet" (or "with luggage area");
  the suburban sets, V-set and Metro give class-level lists only. **Car order is still not published by TfNSW for any class**; only Waratah A
  and Metro have one, both from Wikipedia. The car number list has no licence file, so it is cited as facts and flagged; its V-set blocks overlap
  and its Mariyung blocks do not match TfNSW's counts, so those were not imported.

- **Licence of the car number list (owner, 7 December 2026, v31):** the owner says the author licensed it under a licence with essentially no
  restrictions, because the data is public. The repository has no LICENSE file, so this is the owner's statement, not something checked here:
  which licence it is (Unlicense, CC0, WTFPL or another) is unconfirmed. Until a LICENSE file exists the blocks stay cited as facts, with
  attribution (`packages/vehicles/README.md`).
- **`check-vehicles` built (v31, owner: "yeah sure").** `npm run check-vehicles` (needs a key). It reads no assumed inner field numbers of the
  1007 extensions: it prints them raw for matching against the portal proto. Unit-tested on a fixture whose standard fields come from the
  official bindings and whose extension inner numbers are invented; never run against a real feed.

Still open:
- Is the carriage `name` in the feed a car number (which the number blocks can resolve to class and car type)? Answered by `check-vehicles`.
- The car number repository has no LICENSE file: the owner says the author uses a no-restriction licence. Ask the author to add the file, or
  record which licence it is once seen.
- Where could car order and per-car facilities come from, given that TfNSW's fleet pages do not carry them? Fan wikis are allowed
  but are `wiki-only`; or the feed's own `consist` may carry the facilities (to be counted by `check-vehicles`).

## 10. First real run of `check-vehicles` (owner, 7 December 2026, about 13:40 Sydney time)

Run without a timetable, so trip id match rates are not measured yet. Positions: 212 Sydney Trains, 32 Metro, 26 NSW TrainLink, 9 Inner West
light rail, 18 CBD light rail, 15 ferries, 1,522 buses. **Inner field numbers below are inferred from the values and from the order the
spec lists TfNSW's fields; none is confirmed until the portal proto is read.** Facts first, then what they change.

**What the feed carries**
- **`consist` (VehiclePosition 1007): Sydney Trains 88% of vehicles (186 of 212), Metro 100%, Inner West light rail 100%; NSW TrainLink, CBD light
  rail, ferries and buses none.** Sydney Trains consists have 1, 2, 4, 6, 8 or 10 carriages (8 cars on 136 of 186).
- **Carriage inner fields.** Sydney Trains: field 2 (varint, counts up 1, 2, 3 ...: matches `position_in_consist`) on every carriage, and field 3
  (values 1 to 3: matches per-carriage `occupancy_status`, present on about half the carriages, the same trains that report occupancy). **No
  name, quiet, toilet or luggage field on any Sydney Trains carriage.** Metro: field 1 is a **car type name** ("DTC1", "MPC1", "MC1", "MC2", "MPC2",
  "DTC2", in that order in every sample), field 2 is always 0 (so position is not sent; the order of the list is the order), field 3 occupancy,
  fields 4 to 6 always 0 (probably quiet, toilet and luggage, never set). Inner West light rail: 2 carriages, position and 4 to 6 (all 0), no name.
- **`VehicleDescriptor` 1007** (fields 1 and 2 varint, 1 on almost every vehicle: probably air conditioning and wheelchair access; 3 a string, the **vehicle
  model**; 4 and 5 varints, probably "performing prior trip" and special attributes). **Correction (v129, section 15): field 2 is a count of wheelchairs the vehicle can accommodate, from TfNSW's proto file, not a yes or no). Field 3 holds, for Sydney Trains, **a single set type letter
  (M, T, A, D seen)**; for Metro "Alstom Metropolis"; for NSW TrainLink "XPT", "Xplorer", "Endeavour", "Hunter Railcar"; for light rail the car model
  ("CAF Urbos 100 Light Rail Vehicle", "Alstom Citadis X05 Light Rail Vehicle", "CitadisX05"); for ferries the vessel class; for buses
  "make~model~body~variant". So **the feed names the class for every mode, which is what the fleet reference needs.**
- **`track_direction` (Position 1007): absent in every feed.** The "which end is the front" plan (4.2) cannot use it.
- **Labels and ids.** Sydney Trains: `label` is the trip description ("13:08 Leppington Station to Schofields Station"), present on 85%; `id`
  is a dotted list of carriage numbers (RTTA Technical Document v3.7 section 3.3; see 13.3) (or "WOLL-440-435" style on a few): **no set number (T 45, A 12) anywhere.** Metro: `label` and `id` are the set number
  (RS012). CBD light rail: `X02-X22` (car numbers). Inner West light rail: numeric id, no label. NSW TrainLink: label is the trip text, id like 2529MO.
  Buses: fleet number in `label` (empty on 9 of 1,522). Ferries: vessel name in `id`.
- **Occupancy:** whole-vehicle on Metro and buses 100%, Sydney Trains 42%, none for NSW TrainLink, light rail or ferries.
- **Position age:** Metro median 9 s, ferries 3 s, buses 8 s, light rail 4 to 18 s, NSW TrainLink 50 s, Sydney Trains 79 s with a long tail (p90 about
  4 hours: stale entries such as "NonTimetabled" runs stay in the feed). **Some vehicles send a timestamp of 0**; this made the tool's "max" meaningless
  (1,796,611,346 s). v31.1 ignores zero timestamps and counts positions older than 10 minutes. The app must hide vehicles whose fix is stale.
- Sydney Trains trip ids look like `51AF.959.152.4.M.4.92907221` (the set type letter is the fifth dotted part, equal to the descriptor letter in the
  samples), Metro `0273-001-125-006:1000`, light rail `48886-1143`, buses plain numbers.

**What this changes**
1. **Per-car toilet, quiet and luggage come from the fleet reference, not the feed**, for Sydney Trains at least (and Metro, where the flags exist but are
   always 0). Where the reference has no per-car facts (most classes), the layout view shows the cars and occupancy only.
2. **Car order:** Sydney Trains gives positions 1 to n and no car types, so car types come from the reference's formation, by set type letter. Metro gives the
   car type names itself, which is a car order from the feed (DTC1 ... DTC2) and agrees with the Wikipedia-based order already in the reference.
3. **The car number list cannot be used with the live feed**: no carriage carries a car number (name absent on Sydney Trains). `lookupByCarNumber`
   stays for anything typed by the traveller.
4. **Set number notes** can attach automatically only on Metro and CBD light rail. For Sydney Trains the traveller types the set number (the fallback decided
   earlier, now needed by default) and notes on **class + car position** ("Waratah, car 4") work without it. This corrects the owner's observation
   that the feed "names the set": it names the **class** everywhere and the **set** only on Metro and CBD light rail.
5. **Front of the train:** no `track_direction`, so direction must come from the vehicle's bearing against the stops ahead (current stop and the trip's
   stop order). Still needs one train seen from a platform to know whether position 1 is the front.
6. **Set type letters.** The fleet reference has A, B, D, H, J from the technical document excerpts; **M and T appear in the real feed** (the sample trips
   are on lines that fit Millennium and Tangara) and C, K are not seen in the sample. They are NOT added until the full table of the technical document
   (or a TfNSW page) confirms them: a letter matched to the wrong class would put wrong facilities on screen.
7. Buses carry the bus model string (for example the Custom Denning Element 2 variants); not used yet.

Open after this run: field numbers against the portal proto; trip id match rate (rerun with `data/timetable.bin`); what M, T and the other letters
mean; whether the 12% of Sydney Trains vehicles without a consist are non-passenger or stabled runs; what TripDescriptor field 6 (seen on Metro and
light rail) is.

## 11. Proto confirmed, `/api/vehicles` built, set letters (v32, owner, 7 December 2026)

The owner attached TfNSW's `gtfs-realtime_1007_extension.proto` (portal). **Every inner field number inferred in section 10 is confirmed:**
`CarriageDescriptor`: name 1, position_in_consist 2, occupancy_status 3, quiet_carriage 4, toilet 5 (NONE 0, NORMAL 1, ACCESSIBLE 2), luggage_rack 6,
departure_occupancy_status 7. `TfnswVehicleDescriptor`: air_conditioned 1, wheelchair_accessible 2, vehicle_model 3, performing_prior_trip 4,
special_vehicle_attributes 5. `track_direction` (Position 1007): UP 0, DOWN 1. `TripDescriptor` field 6 is `direction_id` (the "other field" check-vehicles
listed on Metro and light rail). Two readings follow from the proto: Metro's `position_in_consist` of 0 is a value it sends for every car, and **Metro's
quiet 0, toilet 0 and luggage 0 are real statements ("no quiet car, no toilet, no luggage rack")**, whereas Sydney Trains never sends those fields at all
(unknown, not "none"). The proto itself is not stored in the repository (portal login); `apps/proxy/test/fixtures/make-vehicles-1007-fixture.py` says how to
regenerate the test fixture from it.

**Built:** `GET /api/vehicles?modes=rail,metro&trips=id1,id2` (`apps/proxy/src/vehicles.ts`, decoder `decode-vehicles.ts`, types and client in
`packages/realtime/src/vehicles.ts`), bundled to `api/vehicles.js`. Same privacy and caching as delays (15 s per feed, stale up to 2 minutes, only the
asked-for trips returned, only the feeds for the asked-for modes fetched). 15 new tests including a fixture written with the real proto build.
`LiveVehicle` carries id, label, model (set type letter on Sydney Trains), air conditioning, wheelchair, position with bearing, speed and track direction,
fix time (0 is dropped), current stop, whole-vehicle occupancy and the consist (order, position, name, occupancy, quiet, toilet, luggage, only as sent).
Not built: the web or phone display, the notes store, per-vehicle map markers. Not yet run against a real feed through the proxy.

**Set type letters.** The owner's GitHub project (`SamLeatherdale/sydneytrainscarlookup`, `data_sets.csv`) lists M = Millennium, T = Tangara, G = Tangara
(converted), K = K set, C, S, V, A, B, D, H. With the live feed (letters A, D, M, T seen on real runs) the fleet reference now maps A, B, D, G, H, J, K, M, T
to classes; `confirmedInFeed` is true for A, D, M, T. C, S and V are not mapped (no entry or unreconciled blocks).

**Toilet, quiet and luggage from the GitHub project (owner's request): it does not hold them.** Its data is car number blocks, car type names and set
letters. The only facility hints are in car type names (Mariyung "DNL" lavatory and "DND" luggage rack, Oscar "ONL", Hunter "HMT", Endeavour "TE" toilet and
"LE" luggage area), which agree with what the TfNSW pages already gave us (recorded as corroboration in each class's notes). It has nothing on quiet carriages
and nothing on the suburban sets (Waratah, Millennium, Tangara, K-set). So for those the per-car facilities stay unknown rather than guessed; the live feed does
not send them either. A source that does is needed (a fan wiki per set, or TfNSW staff or signage you can photograph).


## 12. First web slice built (v39, 7 December 2026)

Built for the web app only; unverified in a browser and against a real vehicles feed through the proxy.

- **What the traveller sees**, for each transit leg of the **selected** journey (a "Vehicles and notes" drop-down): the class the feed's model maps to (or "no fleet
  details for this set type"), the set number (from the feed on Metro and CBD light rail, **typed by you** on Sydney Trains, always marked with its source), whole-vehicle
  occupancy in words, position age, and for trains a row of numbered carriage boxes coloured by per-car occupancy only where the feed sent it. A car's type is shown
  only from the feed (Metro names its cars) or from the fleet reference when the formation reads the same from both ends (today only Waratah A, eight cars).
  Facilities are shown only when sent or when the reference has them, each with its source, and are never shown as "no".
- **No front of train** is drawn. 4.2 stands: `track_direction` is absent from every feed and no train has been checked from a platform. The panel says so.
- **Map:** a dot per vehicle with a fresh fix (older than 10 minutes, or no fix time, is not drawn and the panel says why). A refresh moves the dot and never refits the map.
- **Data flow:** `fetchVehicles` for the selected journey's trips only, every 30 s while the page is visible. Only modes and trip ids leave the device. Notes never do.
- **Notes:** IndexedDB `transit-notes` in the browser; scopes carriage, set, vehicle, model, route, stop; a note is only the traveller's words, with optional tags,
  1 to 5 rating, and "seen on" date and route filled from the trip. Matching notes show on the journey card ("N notes on this journey") and in the panel, most specific
  scope first. Stop and route notes are matched from the stops and route the trip runs on and are never mixed with vehicle notes. "My notes" lists, searches, edits,
  deletes, **exports and imports one JSON file** (import merges by id, keeps the newer, never deletes).
- **Carriage notes without a set number** attach to class plus car position ("Waratah A, car 4"); with a typed or fed set number they attach to that set and car.
- **Code:** `packages/app-core` (`notes.ts`, `vehicleView.ts`, `journeyVehicles.ts`, 38 tests), `apps/web` (`lib/notesStore.ts`, `components/VehiclePanel.tsx`, `NoteList.tsx`,
  `NotesPanel.tsx`, `MapView.tsx` markers).
- **Known gaps:** tapping a carriage box does not yet pre-select that car in the note form; a typed set number is kept for the session only; the IndexedDB store has no
  automated test; a leg's vehicle is matched by trip id only, so the Sydney Trains 75% match rate applies (an unmatched trip says "Vehicle not assigned yet", which may
  really be "not in our timetable").

## 13. Browsing vehicles in the data browser (v42, 7 December 2026)

`/data.html#/vehicles` lists every vehicle the feeds report, and `#/vehicle/<realtime trip id>` shows one vehicle in full. This is for looking at the data, not for travellers, so it shows what the feed says even where the planner would hold back (a stale position is drawn, flagged with its age).

- **Endpoint:** `GET /api/vehicles?modes=rail,metro&all=1` returns every vehicle in those feeds, each tagged with its `feed`, capped at 6,000 (`truncated: true` when cut). It needs no trip ids and sends nothing about the person. It shares the proxy's 15 s per-feed cache with the per-trip lookups, so browsing adds no upstream calls. The default list leaves buses out (several thousand vehicles); pick Bus to ask for them.
- **List:** counts (reporting, with a position, over 10 minutes old, with a car list, found in the timetable), by model and by how full, feed status, and a table with route, vehicle, class or model, destination, current stop, how full, speed, last fix and car count. Search matches label, ids, model, fleet class (for example `waratah`), route, destination and stop. Positions older than 10 minutes are hidden by default (Sydney Trains keeps stale runs for hours).
- **Vehicle page:** every field the feed sends, the fleet class from `packages/vehicles`, set number, a map, and the car list built the same way as the planner's vehicle panel (no front of train drawn; see 4.2). The trip page shows "Vehicle now" with a link.
- **Limits:** only vehicles the feed ties to a trip id are listed (the decoder drops the others and counts them, which this page does not show yet). A trip the timetable does not hold still lists, with no route. Nothing here has been seen against the real feeds yet.
- **Code:** `packages/app-core/src/vehicleBrowser.ts` (rows, search, summary, fleet class name), `apps/web/src/data/VehicleViews.tsx`.

### 13.1 Raw JSON (v42)

For troubleshooting. The vehicle page has a **Raw JSON** section with the vehicle as the app uses it, and the feed entity exactly as decoded (loaded when opened), each with a Copy button. The vehicles list has two links: the whole list as the app uses it, and the raw decode (filtered by the search box text when there is some).

- **Endpoint:** `GET /api/vehicles?modes=metro&all=1&raw=1` returns each feed's header, stats (entities, vehicles, no trip id, duplicates) and every entity as decoded, including ones with no trip id that the app drops. Add `&match=text` to keep only entities whose JSON contains the text, or use `&trips=id1,id2` instead of `all=1`. Capped at 6,000 entities.
- **Every field:** add `raw=wire` instead of `raw=1` to see the feed with no schema at all: each field by its number (the vehicle is field 4, the consist extension 1007 and so on), nested messages as objects, text as text, fixed-width numbers as both integer and float readings, anything else as hex. This is what to use to find a field the decoder does not know about. The vehicle page shows all three views.
- **Whole feed, untouched:** the vehicle page's own block is filtered to that one vehicle. For everything, use `all=1&raw=wire` (every vehicle, every field, all feeds for the modes), or `raw=bin&feed=<feed id>` to download the upstream bytes exactly as TfNSW sent them (a `.pb` file; feed ids are sydneytrains, metro, nswtrains, lightrail-innerwest, lightrail-cbd, ferries-sydney, buses). The raw views cap at 50,000 entities.
- **Limit:** `raw=1` only reads the fields in `apps/proxy/src/decode-vehicles.ts`; `raw=wire` has no such limit. `npm run check-vehicles` (project root) summarises unknown fields.

### 13.2 What the Sydney Trains technical document says (v42)

Source: *Real Time Train Technical Document v3.7* (RTTA, Open Data), sections 1, 3.4 to 3.6.

- **`stop_id` on Sydney Trains is a track location code** (example in the document: `"Blacktown.BN96 Loc"`), not a stop in the timetable. The app used to say "stop not in the timetable"; the vehicle page now labels it "Location code".
- **Fields now decoded** (they were in the feed and ignored): trip `route_id` (5) and `schedule_relationship` (4); `current_stop_sequence` (3); `current_status` (4: incoming, stopped, in transit); `congestion_level` (6); and in `TfnswVehicleDescriptor` `performing_prior_trip` (4) and `special_vehicle_attributes` (5, meaning not documented).
- **Occupancy wording:** the document says the Sydney Trains feed uses the occupancy numbers 1, 2 and 3 but does not adopt their GTFS meaning, and advises customer messages of "Spaces Available" (1), "Limited Space" (2) and "Service has reached capacity" (3). The app still shows the GTFS wording ("Few seats available" for 2, "Standing room only" for 3). Not changed yet: to decide.
- **Endpoints in the document:** vehicle positions `/v2/gtfs/vehiclepos/sydneytrains`, trip updates `/v2/gtfs/realtime/sydneytrains`, alerts `/v2/gtfs/alerts/sydneytrains`, bundle `/v1/gtfs/schedule/sydneytrains`. It covers Sydney Trains only: it says nothing about v2 for the other modes.

### 13.3 Car numbers in the Sydney Trains vehicle id (v42)

RTTA Technical Document v3.7, section 3.3: the vehicle id "is formed by a dot (.) separated list of the carriage identification numbers forming a train" (example `7654.7655.7656.7657.8532.8533.8534.8535`), and the document says these are masked. A real feed sample (7 December 2026) agrees: a 10-car set with id `1734.9713.3616.7286.8963.9453.5402.6283.3908.2183` and 10 entries in `consist`; the numbers are not in one class's block (one falls in the Waratah A range, another in Tangara), so they are not real car numbers. The earlier note here, "opaque", was wrong about the structure.

- The vehicle page shows "Car numbers in the id" (count and numbers, flagged if the count differs from the car list). They are **not** used to pick a class or name a car.
- The document's `CarriageDescriptor.name` is "Train Carriage ID", but the real Sydney Trains feed sent no `name` on any carriage in the sample (Metro sends the car type there). The order of the numbers in the id is not stated to match the order of `consist`, so they are not paired with cars.
- Not in the document, so not relied on: `license_plate`, `odometer`, `incrementality`, "stop_id is a stop number" (the document and the real feed show a location code on trains), and "special_vehicle_attributes is a bitmask for Wi-Fi" (the document gives only the type and default). These came from an AI summary (Gemini), not from TfNSW.

### 13.4 Quiet carriages (v42)

A pasted AI summary named the field `multi_carriage_details` with a `carriage_sequence`, and a feed address that does not exist. Neither is in TfNSW's document. The real field is the `consist` extension (1007): each carriage has `position_in_consist` (from the driver car), `occupancy_status`, `quiet_carriage` (field 4), `toilet` and `luggage_rack`. The app already decodes all of these. In the real feeds seen on 7 December 2026, Sydney Trains does not send `quiet_carriage` on any car and Metro sends `false` on every car, so the app shows quiet carriages only where a car sends `true`. The scheduled train types in the GTFS bundle (`vehicle_categories.txt`, `vehicle_couplings.txt`, document section 2.3 and 2.4) are not read yet.

**v125:** browse-all vehicles and notes search are now built for the iPhone (Swift not compiled), so the gap listed in section 14 is closed in code.

## 14. iPhone version (v108, 10 December 2026)

The platform rule says no feature is missing from the iPhone, so M5a got its iPhone version. The rules are the web's: the same TypeScript (`buildVehicleView`, `journeyVehicles`, `notes.ts`) answers through the bridge, so both apps say the same words.

- **Decoding on the phone.** The proxy decodes vehicle feeds with protobufjs, which does not run in the phone's JavaScript engine, so `packages/realtime/src/decode-vehicles.ts` reads the same feed with the small wire reader the delay decoder uses (`decodeVehiclesLite`). `apps/proxy/test/decode-vehicles-lite.test.ts` checks it gives exactly the proxy's result, field for field, on the real-format 1007 fixture. Vehicles whose trip is not in the plan are skipped without being read.
- **No proxy.** The phone downloads the vehicle feeds itself with the owner's key (the same way as live delays), so the vehicles proxy is not needed on the iPhone. With no key, the section says live vehicle data needs the key and notes still work.
- **Bridge calls.** `vehicleNeeds`, `loadVehicleFeed` (bytes in), `vehicleLegs` (one entry per vehicle leg: the view, where a note can attach, the notes already kept, plus map markers), and `notesView`, `noteAdd`, `noteEdit`, `noteRemove`, `notesExport`, `notesImport`. Swift keeps the notes in a file (`vehicle-notes.json`, app storage) and passes the list in and out; the engine does every rule.
- **Screen.** A "Vehicles and notes" section on a journey of the latest plan, one drop-down per vehicle leg (what the feed sent, each fact with its source, the carriage squares coloured only where the feed sent occupancy, the typed set number for trains, the notes), an arrow on the map for each fresh position (refreshed every 30 s while the screen is open), and Export and Import of the notes in Settings.
- **Added later (v125):** the browse-all-vehicles view and the notes search (Settings, "Vehicles and notes"; Swift not compiled).
- **Status:** TypeScript tested (`npm test`); the Swift is written, not compiled. `scripts/pending-tests.sh` item "Vehicles and notes" (i) is the check.

## 15. Other modes: buses, ferries, light rail (v129, 14 December 2026)

The remaining M5a item. Spec 3.4 said these modes show position, whole-vehicle occupancy, vehicle model and accessibility flags where present, and the same notes, with no carriage view. Position, occupancy, model and notes already worked through the train code (the view is built from the same fields for every mode). What was wrong or missing, and what changed:

- **Wheelchair field corrected.** Section 10 and the type comment called `wheelchair_accessible` a value of unknown meaning. TfNSW's own proto file (`tfnsw-realtime (002).proto`, on the Open Data portal, read 14 December 2026) says: "Indicates the number of wheel chairs that can be accommodated on this vehicle", default 0. So the 1 seen on almost every vehicle means room for one wheelchair, not a yes or no, and the standard GTFS-realtime meaning (0 none, 1 unknown, 2 accessible, 3 not) does **not** apply. The view says "Room for N wheelchair(s)" for 1 or more, and says nothing for 0 or a missing value (0 is the default, so it cannot be told from "not sent"; "not accessible" is never claimed). Source shown as "from the feed".
- **Bus model text.** The feed's bus model is "make~model~body~variant" (for example "Scania~L94~Custom Coaches~TBA") and was shown to the traveller raw. It now reads "Scania L94" with "Custom Coaches" on its own line; empty parts and placeholders (TBA, TBC, N/A, unknown) are dropped. **Unverified:** the order of the four parts is read from feed samples and a TfNSW forum post, not from a TfNSW definition. A string with no "~" is shown whole; a string of only placeholders falls back to "<route> vehicle".
- **What the vehicle is called.** Buses: the fleet number in `label` (empty on 9 of 1,522 in the 7 December survey). Ferries: the vessel name in `id`. Shown as "Fleet number 2443 (feed)" and "Vessel Lady Herron (feed)". Metro and CBD light rail keep their set number line; Inner West light rail has neither a label nor a set number, so it shows its model only.
- **Vehicle notes key.** Notes on a vehicle attach to the fleet number for buses and to the vessel name for ferries. Before v129 they attached to the feed's `id`, which for buses looks like "30061_837747_2443_575_1" in a 2019 TfNSW forum sample (not seen in the 7 December survey, which recorded labels only); if that id changes from trip to trip, a note on it would never be found again. A bus with no fleet number now offers no vehicle note (the route, model and stop notes remain). Trains, Metro and light rail still use the feed's id as before.
- **Not built:** `special_vehicle_attributes` (TfNSW: "ad-hoc temporary additional vehicle attribute information, for example Christmas buses"; its values are not documented, so nothing is shown); per-mode fleet references for buses, ferries and light rail (the fleet reference holds trains and Metro only; a model string is shown as the feed sent it); air conditioning is shown as before.
- **Where:** `packages/app-core/src/vehicleView.ts` (`busModelText`, `wheelchairText`, new `VehicleView` fields `identity`, `modelDetail`, `wheelchairText`, `noteVehicleId`), web `VehiclePanel.tsx`, iPhone `VehiclesView.swift` and `Models.swift`. Tests: `packages/app-core/test/otherModes.test.ts` (13). The iPhone Swift is written, not compiled. Check (j) in `scripts/pending-tests.sh` "Vehicles and notes" is the real-feed check.
