# Places beyond stops (M17): addresses, businesses, landmarks and contacts

Owner, 12 December 2026: "Have it geocode the inputted locations, so places, addresses, and other stuff all work and maybe even names of people from the user's contacts."

## 1. What was true before

The From and To fields searched only stops and stations (on the phone, from the timetable). The planner itself already plans from **any point**: it walks from the point to nearby stops (`maxAccessWalkM`), so a coordinate from any source works with no engine change.

## 2. Built in v117 (iPhone; not compiled when written)

`PlaceLookup.swift`, used by every place field (so the several-stops screen gets it too):

| Source | How | Switch |
|---|---|---|
| Stops and stations | the engine, on the phone, instant (unchanged) | always on |
| Addresses, businesses, landmarks | Apple Maps search (`MKLocalSearch`), biased to Greater Sydney, up to 5 results, asked 0.4 s after typing stops | Settings, Places, "Find addresses and places" (on) |
| People in Contacts | the typed name is matched against Contacts **on the phone**; each match with a street address is placed on the map through the same Apple Maps search; shown with the person's name and the address under it | Settings, Places, "Find people from Contacts" (off; turning it on asks for Contacts access) |

Results show a small symbol for what they are (stop, place, address, person). A result that repeats a stop's name is dropped.

## 3. Privacy (the owner should confirm this wording)

- Stops and stations: nothing leaves the phone.
- Addresses and places: **the typed text is sent to Apple Maps.** This is new; before v117 nothing typed left the phone. Hence the switch.
- Contacts: read only after the owner allows it. The contact list is never uploaded. Only the street address of a contact whose name matches what was typed is sent to Apple Maps, to find its position.
- The position (GPS) still stays on the phone.

## 4. Not done

- **Web app (v131):** built with Nominatim (OpenStreetMap), kept because it is free, needs no key and is already in the field. The typed text is sent to nominatim.openstreetmap.org **only when the person presses Enter or the search line**, never while typing, which is also the service's usage rule; results stay inside Greater Sydney (`bounded=1`), results that repeat a listed stop are dropped, and the field says when a place is outside the timetable area. The web has no Contacts (a browser cannot read them), a platform limit. Photon was not compared. Tested with a fake fetch (`geocode.test.ts`); not run against the live service.
- **Home, Work and "My location"** as quick picks: not asked for; easy to add on the same lookup.
- **Outside the timetable area:** on the web the search is limited to Greater Sydney and says so when nothing is found. On the iPhone a place outside it can still be chosen and the planner will say no journey was found; a clearer message there is not written.
- **Tests:** the lookup talks to Apple's servers, so the simulator tests do not cover it. A fake source for unit tests is the next step if this is kept.

## 5. Open questions

1. Is sending typed text to Apple Maps acceptable? (The web's Nominatim search is on request only, so it has no switch.) (Default switch is on; say if it should be off until chosen.)
2. Show contacts without a street address? (Today they are skipped.)
