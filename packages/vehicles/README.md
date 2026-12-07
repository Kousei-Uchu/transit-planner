# @transit/vehicles

Curated fleet reference for the vehicle view (spec: `docs/vehicle-features.md`, section 4.3). Pure TypeScript, no network.

## Rules

- **Every entry names the page it came from** (`sources`, with the date read and the page's own last-modified date).
- **Transport for NSW wins over a wiki.** Where they disagree, the TfNSW figure is used and the difference goes in `notes`.
  An entry or a car order that rests on a wiki alone is marked `wiki-only`.
- **Nothing is written from memory.** A fact a page does not state is left out, not set to false. In particular the TfNSW fleet
  pages list no toilet, quiet-carriage or luggage information, so none is recorded; those stay "from the feed" until a source is chosen.
- **A lookup that does not match exactly returns "no fleet details for this set type"**, never a guess.
- The car order says nothing about which end is the front. That is decided by `check-vehicles` against a real train (spec 4.2).

## Files

- `fleet/sydney-trains.json`: Waratah (A set), Waratah Series 2 (B set), Millennium, Tangara, K-set.
- `fleet/intercity.json`: Oscar, Hunter, V-set, Endeavour, Mariyung.
- `fleet/metro.json`: Sydney Metro Metropolis (class-level features only; the car order is wiki only).
- `fleet/car-numbers.json`: car number blocks from a third-party list (see below). Never official.
- `src/types.ts`, `src/fleet.ts`: types, `lookupFleet`, `lookupBySetType`, `lookupByCarNumber`, `validateFleet`.
- `test/fleet.test.ts`: every entry sourced, formations only from a stated source, facilities only from official pages, lookups never guess.

## Per-car facilities

`carTypes[].facilities` (toilet, luggage rack, bike rack, quiet carriage) is filled only where the source states it for that car type.
Today that is Mariyung (the TfNSW page has a row per car type) and the toilet car of Oscar, Hunter and Endeavour (named "with toilet" by TfNSW).
Absent means not stated, never "no". The suburban sets and Metro have none: their pages carry class-level feature lists only.

## Car number blocks (third-party)

`fleet/car-numbers.json` comes from https://github.com/SamLeatherdale/sydneytrainscarlookup (`src/data/data_ranges.csv`, last commit 2025-02-23).
The repository has no LICENSE file. The owner says the author licenses it with essentially no restrictions because the data is public (7 December 2026);
which licence is unconfirmed, so the blocks are still cited as facts with attribution, nothing else is copied, and the file is easy to remove.
Worth asking the author to add a LICENSE file, so redistribution rests on something written down. The blocks are allocations, not proof every number was built (counts differ slightly from TfNSW's).
Hunter and Endeavour blocks agree with Wikipedia and are marked corroborated. V-set and Mariyung blocks were not imported (see `notImported`).
Whether the realtime feed's carriage `name` is a car number is unknown until `check-vehicles` has been run, so nothing uses these lookups yet.

## Adding a class

Read the TfNSW page, copy the figures as the page gives them, add a source with the read date, and run `npm test`.
`validateFleet` rejects an entry with no source, a formation using an unknown car type, facilities on a class without official evidence,
and overlapping car number blocks.

## Not covered yet

NSW TrainLink Regional (XPT, Xplorer), the new Regional Rail fleet, the C set and S set (not on the TfNSW fleet index), Sydney Metro Western
Sydney Airport trains, light rail. The trip id set type letter C (C set) is on record but has no class to attach to.
