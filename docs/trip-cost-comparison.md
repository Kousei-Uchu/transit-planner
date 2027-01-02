# Opal against driving: fuel and tolls (M10j), and tolls (M10i)

Owner, 12 December 2026: "An option to compare the Opal fare against fuel costs (user can enter their car's brand, model, year, and odometer, and fuel price, as well as optionally time and distance for externally calculated driving routes, and it then calculates which is cheaper, and by how much, including tolls. This is an unimportant feature for when we start road nav work." And: "I forgot to add tolls to the roadmap and features list."

**Placement:** with the road work (M10), Tier 3. Not started. Written down so it is not lost.

## 1. Tolls (M10i)

- Sydney toll roads are priced by distance on each road, by time of day and by vehicle class, and some have a cap. The data source is **not chosen** (Transport for NSW publishes toll information; whether it is machine-readable is unverified).
- Road navigation (`road-navigation.md` section 6) already has "avoid toll roads". Tolls add: the route's toll cost shown with its time, and "avoid tolls" being a cost trade ("saves $9.20, adds 6 min").
- Until there is a road graph, a toll can only be **entered by the user** with the external route (section 2).

## 2. The comparison (M10j)

Inputs, all kept on the phone:

| Input | Notes |
|---|---|
| Car | brand, model, year, odometer (from these, a typical fuel use per 100 km; the source of that table is **not chosen**: it may be a bundled table, or the owner may type the figure) |
| Fuel price | per litre, typed (a live price needs a source: not chosen) |
| Route, optional | driving time and distance, and any tolls, from an outside app, until our own road routing exists |
| Parking, optional | per day or per hour, typed (the owner did not ask; listed because it often decides the answer) |

Output: Opal fare (for the whole party, v117) against fuel plus tolls, which is cheaper and by how much, with the assumptions listed.

**Running costs.** Fuel alone understates a car trip. Servicing, tyres and depreciation per kilometre are optional extras; the odometer reading would feed those. Off by default, and the comparison says which costs it includes.

**Built in v147, logic only:** `packages/app-core/src/tripCost.ts`. Fuel and tolls only by default, running costs as an option (the proposed answer to question 2). Fuel use and price are typed; no table or live price.

**Screens in v199:** Compare with driving under a journey, web and iPhone. One way; fuel use, price, tolls and parking typed; the iPhone fills in the distance from the drive planner. Toll pricing is not fetched here yet.

## 3. Open questions

1. Where does fuel use come from (a bundled table of makes and models, or typed)?
2. Include running costs by default, or fuel and tolls only (the owner's wording)? Proposed: fuel and tolls only, running costs as an option.
3. Toll data source.
