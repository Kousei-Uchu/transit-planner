# M15 Saved trips (specified 9 December 2026, built in v99, unverified)

Owner, 9 December: "Yes to the saved trips" (the Opal Travel app has trip tracking and saved trips). Everything below marked *proposed* is a default for the owner to accept or change.

1. **Save a journey** from a results screen: origin, destination, the chosen journey and the time it was planned for. *Proposed:* kept on the device only, no account and no backend.
2. **Open a saved trip** and re-plan it live for now or a chosen time. *Proposed:* the saved journey is a starting point, not a fixed plan; live delays and alerts apply as in M3.
3. **Follow a saved trip** with the M5 tracker.
4. **Platform rule:** built for the iPhone first as the main interface, and present on the web too. Where possible it is built and tested on the web first. See `docs/roadmap.md` section 5.
5. **Settled by "defaults" (owner, 9 December):** no sync between the iPhone and the web (that would need storage that is not on the device), and M15 sits in Tier 2 after M7.

## Built in v99

- **Shared rules:** `packages/app-core/src/savedTrips.ts`. A saved trip keeps the two places, the date and time of day it was planned for, the passenger type, and a snapshot of the chosen journey (each leg's kind, from, to, and for vehicles the route name and id; scheduled times only, never live ones). Up to 50 trips, newest first; a full list is refused with a reason, never trimmed silently. Names are limited to 80 characters and default to "Origin to Destination". Reading is forgiving: a damaged trip is dropped without losing the others, duplicate ids keep the first, junk gives an empty list.
- **Plan again (point 2):** `replanQuery` gives the query for "leaving now" (rounded up to 5 minutes, Sydney time), "the saved time of day, today" or a chosen date and time. The saved journey is only a starting point: the new search uses today's timetable, and live delays and alerts apply as in M3. `findSameRoute` then says which new journey uses the same routes in the same order (walks ignored), so the screen can say "your saved route is option 2" or "is not running in this search".
- **Follow (point 3):** after planning again, the usual "Follow this journey" on the new journey is the follow. No separate follow code.
- **Web:** `apps/web/src/lib/savedTripsStore.ts` (IndexedDB, `transit-saved-trips`), `SavedTripsPanel.tsx`, and a "Save this trip" button on the selected journey. Opening a trip fills in the From, To, date, time and fare type, and the usual search runs.
- **iPhone:** the same rules through new bridge calls (`savedTripsView`, `savedTripAdd`, `savedTripRename`, `savedTripRemove`, `savedTripReplan`, `savedTripMatch`; tested in Node and in the bare JavaScript context). Swift keeps the list in `saved-trips.json` (Application Support, written atomically) and passes it in as opaque JSON, so it holds no copy of the rules. `SavedTripsView.swift` (bookmark button on the planner screen), "Save this trip" on the journey screen, `SavedTripsTests.swift`. Swift not compiled.
- **No sync, no server (point 5):** the lists on the two apps are separate and stay on each device.
- **Not checked:** the web screen in a browser, the Swift on a Mac or phone, and what the saved-trip names look like with real place names.
- **Not built:** saving the walking leg's routed path, a "leave at" reminder, and editing a trip's places (delete and save again instead).

