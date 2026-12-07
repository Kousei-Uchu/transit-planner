# Previous-day (past-midnight) trips

Added in v26. Unit-tested only; not yet run on the real timetable.

## The problem

GTFS gives a run that crosses midnight stop times above 24:00:00 on the day it started. A run that leaves at 23:30
on Friday and reaches its last stop at 25:10 belongs to Friday's service. A search for Saturday 00:30 therefore needs
Friday's runs that are still going, which the engine ignored before v26.

## How it works

- At construction, each pattern whose runs reach their last stop at or after 86,400 s gets a "twin" pattern holding
  only those runs. The twin shares the trip objects with the real pattern, so no timetable data is copied. Order is
  kept, so the non-overtaking assumption still holds.
- Twins have indices from `timetable.patterns.length` upward and are indexed by stop like any pattern.
- A search for date D computes service flags for D and for D-1. Twins use the D-1 flags and read their times 86,400 s
  earlier, so a 25:10 stop time is 01:10 on D. A run that left before midnight cannot be boarded (its shifted time is
  negative) but can be ridden on from a stop after midnight.
- Result legs report the real pattern index (route shapes still match) and `serviceDayOffset: -1`. Times are on the
  query date's clock.
- Option `previousDayTrips` on `EngineOptions` (default true). `engine.overnightTripCount` says how many runs the
  twins hold.

## Live data and alerts

- Engine: live updates reach twins only when the update's `start` equals the previous day's date key. An update with
  no start date could belong to today's run of the same trip id, so it is ignored for twins.
- `applyLive`: a leg with `serviceDayOffset: -1` only uses a feed entry whose `start` is the previous day.
- Alerts: a trip alert with a `tripStart` matches a previous-day leg only when `tripStart` is the previous day.
- The proxy keys trips by id, so if a run has the same id on two consecutive days and both appear in the feed, one entry
  wins. This only matters around midnight.

## Limits

- Runs of the next service day are not searched. A search at 23:30 sees today's runs that continue past midnight, but
  not tomorrow's first services when they start before today's last ones end.
- Not measured on real data: twin count, extra memory (expected small, since only midnight-crossing runs are kept) and
  how many night searches now succeed. `npm run bench-real` prints all three.

## Tests

`packages/engine/test/overnight.test.ts` and `packages/realtime/test/overnight.test.ts` (19 tests). Breaking the day
flags, the time shift or either date rule makes tests fail.
