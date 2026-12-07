# Opal fare estimates (M4)

Added in v27, updated with the owner's workbook later the same day; weekly cap, Manly and Stockton ferry rules and Metro-to-train changes added in v28 (7 December 2026). Package `@transit/fares`. Unit-tested against figures read
straight from Transport for NSW's workbook and the IPART fact sheet. Never compared with a real Opal charge: that needs the
owner's spot-checks (see `scripts/pending-tests.sh`). Everything shown is labelled an estimate.

## Sources (read 7 December 2026)

- IPART fact sheet "Opal fares from 14 July 2025": every price, the daily caps, the transfer discount.
- Transport for NSW "Opal fares business rules and information" v1.5 (open data portal): peak windows, journey and
  transfer rules, how distance is measured, how caps work, the Opal day.
- Time Out Sydney, 6 July 2026, and ABC News, 30 June 2026: Opal fares stay at 2025 prices for 12 months. So the July 2025
  table is the one in force. **The end date (assumed 1 July 2027) is not published in what was read.** After it the code adds a
  note that prices may have changed. A new price list is a new `FareTable` in `tables.ts`; the rules code does not change.
- nsw.gov.au/about-nsw/public-holidays: the holiday list in `NSW_PUBLIC_HOLIDAYS` (December 2026 to the end of 2027).

- The owner's copy of the workbook "Open Data Opal Distance Tables and Opal Fare Values" (June 2026 edition, from the NSW open
  data portal). Its sheet "Opal Fare Values 29 June 2026" has the same prices as July 2025, so the freeze is confirmed there. It
  also has the caps, the $2 and $1 transfer discounts for every pair of modes (rail, bus, light rail, ferry), the 30 percent
  off-peak discount (train, bus, light rail; ferry 0), the child price rule (adult price halved, rounded down), and the airport fees.
  Its sheet "2026 New Rail Track Distance" has track distances between all 322 train and metro stations (built into
  `packages/fares/opal-tables/rail-track-distance.json` by `tools/fares-data/build-rail-distances.py`). Light rail and ferry sheets only hold
  coordinates and a straight-line formula, matching the rule in the business rules.
- transportnsw.info "Opal peak and off-peak fares" and the NSW Government release of 15 September 2023: peak is Monday to Thursday
  (not public holidays) 06:30 to 10:00 and 15:00 to 19:00; since 16 October 2023 Fridays are off-peak (30 percent off) all day.

## Rules implemented

- **Prices**: adult, child/youth, concession (same prices as child/youth in the 2025 sheet), Gold Opal (concession prices
  with the $2.50 daily cap). Integer cents. Bands: train/metro 0-10, over 10-20, 20-35, 35-65, over 65 km (exactly the limit is
  the lower band); bus and light rail 0-3, 3-8, over 8; ferry 0-9, over 9.
- **Peak** (Monday to Thursday only): Sydney Trains, Metro, bus, light rail 06:30 to 09:59:59 and 15:00 to 18:59:59;
  NSW TrainLink (intercity) from 06:00. Off-peak is 30 percent off and applies all day Friday, Saturday, Sunday and
  public holidays. Ferries have no off-peak price. The period comes from the first tap-on of each part.
- **Journey**: trips with less than 60 minutes between tap-off and the next tap-on. The planner's walk between vehicles
  counts toward that gap. 60 minutes or more starts a new journey, with no discounts between them.
- **Train changes**: changing from one train to another, or between train and Metro, at the same station (less than 60 minutes apart) is
  priced as ONE trip, from the first boarding station to the last alighting station, because Opal only sees the taps at the gates.
  Found in v27 from the owner's `check-fares` output: Cabramatta to Hornsby via Strathfield is 38.4 km end to end (band 4) though each
  leg is under 35 km. Metro to train was joined in v28 on the strength of the transportnsw.info "Opal benefits" page (changing between
  Metro, Sydney Trains and NSW TrainLink intercity counts as one journey, no tap off and on, a single fare); the business rules only say
  that train and Metro are one intra-modal group. Not yet checked against a real Metro-to-train trip. A change that needs a walk between
  differently named stations is two trips in one intra-modal run, at the higher band.
- **Intra-modal**: consecutive trips in the same group (train and metro are one group) cost the highest band once.
- **Transfer discount**: each change of mode inside a journey takes $2.00 (adult) or $1.00 (others) off the later fare,
  never below zero.
- **Daily cap**: adult $19.30 Monday to Thursday and $9.65 other days; child and concession $9.65 and $4.80; Gold $2.50.
  The Opal day runs 04:00 to 03:59:59. The caller can pass `spentTodayCents` so the cap applies to what has already been
  charged that day.
- **Weekly cap** (v28): adult $50, child/youth and concession $25, Gold $17.50 (seven daily caps, so it never binds first). The Opal
  week runs Monday to Sunday (transportnsw.info). Caps are applied after discounts, daily cap first, then the weekly cap on what is left.
  The caller passes `spentThisWeekCents` (everything charged this Opal week before this trip, today's spend included); the web app has
  "Spent today" and "Spent this week" boxes, blank meaning unknown (no cap applied beyond the trip's own fare). Airport station access
  fees are outside both caps. The exact moment the week turns over (midnight or the 04:00 Opal day start) is not stated in the sources;
  the planner does not decide it, because the traveller types the week's spend.
- **Weekly travel reward: removed.** The half-price-after-8-journeys reward was withdrawn on 16 October 2023 (IPART fact sheet "Opal fares
  from 16 October 2023"; Friday off-peak replaced it). Business rules v1.5 still mention it in passing (in the transfer-discount note);
  that is leftover text. Nothing models it. Earlier versions of this document listed it as "left out"; that was wrong.
- **Stockton Ferry** (Newcastle to Stockton): in the Opal network but priced with **bus fares and rules** (business rules, Terms and
  Definitions). The planner treats a ferry leg in the Hunter (north of latitude -33.2) or with "Stockton" in a stop name as a bus leg:
  straight-line distance, bus bands (one crossing is band 1: $3.30 peak, $2.31 off-peak for an adult), off-peak available, and a bus
  then Stockton Ferry is one intra-modal bus run (highest band once, no $2 discount). Detection is by position and name, because the
  GTFS route has no marker for it; `npm run check-fares` lists how each ferry route is classified.
- **Manly Ferry** (F1): no tap off; the journey runs **130 minutes from tap on**, not 60 from tap off (business rules, section 2.3 and the
  Journey definition). A leg after a Manly Ferry therefore joins the journey if it starts less than 130 minutes after the Manly tap on
  (transfer discount applies if the mode changes; a second ferry is intra-modal, so a Manly return inside 130 minutes costs nothing extra
  by the intra-modal rule, which is an inference from the rules and not seen on a real charge). The fare itself needs no special
  case: Circular Quay to Manly is about 9.5 km in a straight line, so it falls in ferry band 2 by distance. Detected by route name F1 or
  "Manly" in a stop name. Other ferries keep 60 minutes from tap off.
- **Range**: distances are estimated (below), so the fare is computed at a low, expected and high distance. When they
  differ the card shows "$4.33 to $5.38" and the expected value is used for sorting.

## Distances

Opal charges train and metro on track distance and bus, light rail and ferry on straight-line distance between stops.

- Train and metro: the track distance for the boarding and alighting station from the Opal table, matched **by name** (the compiled
  timetable keeps stop names, not Transport for NSW station numbers). "Central Station, Platform 16" is matched to "Central". No range
  is shown for these. Names that do not match fall back to the sum of straight lines between stops times 1.00 / 1.03 / 1.08 (a
  guess), and the estimate says so. Not yet run on the real timetable: `npm run check-fares` lists the stops that do not match.
- The workbook has two rail sheets. "Rail" (older) shows 3.21 km for many inner-city pairs; "2026 New Rail Track Distance" shows
  1.28 km for Central to Town Hall and is used here. The workbook does not say from what date the new sheet applies. Differences
  are small outside the inner city (Central to Parramatta 23.2 vs 23.04 km) so a wrong choice rarely changes a band.
- Bus, light rail, ferry: straight line between boarding and alighting stops from the timetable's coordinates, plus or minus 2 percent
  (Opal uses its own stop coordinates, which this workbook only lists for light rail and ferry wharves).

## Left out on purpose (the estimate says so where it matters)

- Weekly station access fee (SAF) cap ($37.75 adult, $33.83 child/concession, as read from the workbook): the business rules say it applies
  to Opal cards and not to contactless; not modelled, so a long run of airport trips is overestimated.
- A peak boundary crossed in the middle of an intra-modal run (the first tap-on sets the period for the whole run).
- Opal single trip tickets (the estimate assumes an Opal card or contactless).
- Trips that cross the 04:00 Opal-day boundary are capped as one day, by the first tap-on.
- Which payment card was used: contactless caps only apply when every trip uses the same card or device.
- Coaches and other non-Opal modes (`other`): the leg is left out and the result is marked incomplete.

## Airport station access fee

For a train trip to or from the Domestic or International Airport station the estimate adds a fee on top of the fare, outside the
daily cap: adult $18.61 (from Green Square $12.74, from Mascot $10.34, between the two airport stations $5.20); child and
concession $16.64 for the standard case only. The workbook gives no other child or concession amounts, so none is added for those
and the estimate says so. **Assumption to confirm:** the workbook lists these amounts without saying whether they are added to
the fare or replace it; the business rules say "added to the applicable fare band". Check one real airport trip.

## Things to confirm

0. Metro to train changes (Chatswood, Epping, Central, Sydenham...): the planner now prices them as one trip end to end. Check one real
   trip, for example Central to Chatswood by Metro then a train on to Wahroonga: is the charge the Central to Wahroonga distance?
   If a particular interchange needs a tap, the higher-band rule applies there.
0a. Manly: a Manly Ferry out and back within 130 minutes (and a Manly Ferry then a bus or train): compare with what Opal charged.
0b. Stockton: one crossing at peak should be $3.30 and off-peak $2.31 (adult); a bus then the ferry should be one bus fare.
0c. Weekly cap: after a week near $50, does the estimate with "Spent this week" filled in match what Opal took?
1. Airport fee is added on top of the fare (above).
2. The T-line test for Sydney Trains vs NSW TrainLink (`serviceOf` in `adapt.ts`) is a guess from route short names.
   `npm run check-fares` prints how every real rail route is classified.

## Where it is used

Web only: a "Fare type" selector, a fare in each journey card and a line under the selected journey. The iPhone app is not
touched (M2 is sidelined); the package is plain TypeScript so it can be used there later.
