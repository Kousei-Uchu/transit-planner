/**
 * Opal against driving (M10j) and tolls as a cost trade (M10i); docs/trip-cost-comparison.md. Pure logic with every
 * input typed by the user: no toll prices, no fuel use table and no live fuel price are sourced yet. Amounts are whole cents.
 */
export interface DrivingTrip {
  km: number;
  /** Tolls on the route, typed from an outside app until our own road routing prices them. */
  tollsCents?: number;
  /** Parking for the trip, typed. */
  parkingCents?: number;
}

export interface CarCosts {
  litresPer100km: number;
  fuelCentsPerLitre: number;
  /** Servicing, tyres and depreciation per km. Counted only when `includeRunning` is set (off by default). */
  runningCentsPerKm?: number;
  includeRunning?: boolean;
}

export interface DriveCost {
  fuelCents: number;
  tollsCents: number;
  parkingCents: number;
  runningCents: number;
  totalCents: number;
  /** What the total includes, in words, so the comparison never hides an assumption. */
  included: string[];
}

export function driveTripCost(trip: DrivingTrip, car: CarCosts): DriveCost {
  const fuelCents = Math.round((trip.km * car.litresPer100km * car.fuelCentsPerLitre) / 100);
  const tollsCents = trip.tollsCents ?? 0;
  const parkingCents = trip.parkingCents ?? 0;
  const useRunning = car.includeRunning === true && car.runningCentsPerKm !== undefined;
  const runningCents = useRunning ? Math.round(trip.km * car.runningCentsPerKm!) : 0;
  const included = ['fuel'];
  if (trip.tollsCents !== undefined) included.push('tolls');
  if (trip.parkingCents !== undefined) included.push('parking');
  if (useRunning) included.push('running costs');
  return { fuelCents, tollsCents, parkingCents, runningCents, totalCents: fuelCents + tollsCents + parkingCents + runningCents, included };
}

export interface CostComparison {
  cheaper: 'opal' | 'car' | 'same';
  byCents: number;
  opalCents: number;
  car: DriveCost;
  /** Plain sentences listing what was and was not counted. */
  assumptions: string[];
}

/** `opalCents` is the fare for the whole party (v117); the car cost is for the car once, however many ride in it. */
export function compareOpalToCar(opalCents: number, trip: DrivingTrip, car: CarCosts): CostComparison {
  const cost = driveTripCost(trip, car);
  const diff = opalCents - cost.totalCents;
  const assumptions = [`The car cost counts ${cost.included.join(', ')}.`];
  if (trip.tollsCents === undefined) assumptions.push('No tolls were entered, so none are counted.');
  if (trip.parkingCents === undefined) assumptions.push('No parking was entered, so none is counted.');
  if (!(car.includeRunning === true && car.runningCentsPerKm !== undefined)) assumptions.push('Servicing, tyres and depreciation are left out.');
  return { cheaper: diff === 0 ? 'same' : diff > 0 ? 'car' : 'opal', byCents: Math.abs(diff), opalCents, car: cost, assumptions };
}

export const dollars = (cents: number): string => `$${(cents / 100).toFixed(2)}`;

/** One line for the screens, so the web and the iPhone say the same thing (v199). */
export function comparisonHeadline(c: CostComparison): string {
  const both = `Opal ${dollars(c.opalCents)}, car ${dollars(c.car.totalCents)}`;
  if (c.cheaper === 'same') return `Both cost the same. ${both}.`;
  return `${c.cheaper === 'car' ? 'Driving' : 'Opal'} is cheaper by ${dollars(c.byCents)}. ${both}.`;
}

export interface RouteTolls {
  tollsCents: number;
  /** The top of the range when the price is not one figure; `tollsCents` is then the bottom. */
  maxTollsCents?: number;
  seconds: number;
}

/**
 * Avoiding tolls as a trade, worded as the owner asked: "saves $9.20, adds 6 min". With price ranges the saving is a range too,
 * or "up to" when it may be nothing. Undefined when avoiding cannot save anything. `savesCents` is the largest saving.
 */
export function tollTrade(withTolls: RouteTolls, avoiding: RouteTolls): { savesCents: number; addsSeconds: number; text: string } | undefined {
  const most = (withTolls.maxTollsCents ?? withTolls.tollsCents) - avoiding.tollsCents;
  if (most <= 0) return undefined;
  const least = withTolls.tollsCents - (avoiding.maxTollsCents ?? avoiding.tollsCents);
  const saving = least === most ? dollars(most) : least > 0 ? `${dollars(least)} to ${dollars(most)}` : `up to ${dollars(most)}`;
  const addsSeconds = avoiding.seconds - withTolls.seconds;
  const minutes = Math.round(Math.abs(addsSeconds) / 60);
  const time = addsSeconds >= 60 ? `adds ${minutes} min` : addsSeconds <= -60 ? `saves ${minutes} min` : 'about the same time';
  return { savesCents: most, addsSeconds, text: `saves ${saving}, ${time}` };
}
