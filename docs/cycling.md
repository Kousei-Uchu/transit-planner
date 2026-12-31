# Cycling (M10g)

Written 14 December 2026 (v145). Cost rules built in `packages/app-core/src/cycling.ts`; no road graph (M10h), screen or guidance yet. Every number is proposed and untried on a bike.

## Route style
- `safer` (default): separated paths 1, shared paths 1.1, painted lanes and quiet streets 1.2, unclassified 1.4, tertiary 1.6, secondary 2.2, primary and trunk 3, times the riding time.
- `faster`: riding time only.

## Where a bike may go
- NSW: riders 16 and over may not ride on a footpath unless supervising or accompanying a child under 16 (https://www.nsw.gov.au/driving-boating-and-transport/roads-safety-and-rules/bicycle-safety-and-rules/riding-bikes-near-pedestrians, read 14 December 2026). A profile switch covers this. A footway tagged for bicycles may be ridden.
- Where riding is not allowed (footpath, steps, wrong way on a one-way street, `bicycle=no` or `dismount`), the route may push the bike at 1.2 m/s. Never on a motorway or trunk road.
- Motorways only when tagged for bicycles. Signs not in OpenStreetMap are not known.

## Speed
15 km/h on the flat; uphill divided by (1 + 10 × gradient); downhill at most 1.4 times faster; 0.75 on unsealed surfaces.

## Not done
Road graph, turn-by-turn wording, lights and crossing delays, traffic volume, bike parking, taking a bike on public transport.

## Live guidance (v196)

The cycling screen's Start ride follows the planned route with the driving guide (`driveGuide.ts`) in a riding mode: no lane advice, turn timing assumes 20 km/h, off route at 35 m and arrived at 20 m (all proposed), and a spoken warning on reaching a stretch to push.
