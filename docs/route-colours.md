# Route colours

Source: the "Transport Network Colour Chart" supplied by the owner on 7 December 2026 (v42). Code: `packages/app-core/src/routeColors.ts` (`routeColor`, `routeChip`, `textOn`).

- **Where it applies:** route chips, route and trip pages, the journey line and vehicle dots on the web map, vehicle pages, the journey list and the iPhone app. Mode chips and mode filter buttons keep the mode colours in `MODE_STYLE` (Metro was changed to the chart's M1 colour).
- **Matching:** Sydney Trains T1 to T9, Metro M1, ferries F1 to F10 and STKN, and light rail L1 to L4 and NLR are matched on the route short name, only within the right mode. Intercity lines (Blue Mountains, Central Coast and Newcastle, Hunter, South Coast, Southern Highlands) are matched on the short code (BMT, CCN, HUN, SCO, SHL; **assumed, not checked against the compiled timetable**) or on words in the long name. Regional trains and coaches are matched on the `nswtrains` feed (rail mode and bus mode). Anything else, including all Sydney buses (the chart has none), keeps its mode colour.
- **Text colour:** white or near-black, whichever has the better contrast, because several chart colours are light (T1, F4, F9, F10).
- **Chart inconsistency:** L4 prints RGB 206/12/78 (#CE0C4E) but hex #BB2043. The hex is used. Please confirm which is right.
- **Not applied:** the data browser stop page map keeps the mode colour (a stop has many lines).
