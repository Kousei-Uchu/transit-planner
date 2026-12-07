import type { AirportFeeKind } from './rail-distances';
import { FARE_TABLES, NSW_PUBLIC_HOLIDAYS, tableFor, type BandFares, type FareTable, type PassengerType, type PeakOffPeak, type RateSet } from './tables';

/** Fare groups. Train and Metro are one group because Opal treats a change between them as intra-modal. */
export type FareGroup = 'rail' | 'bus' | 'lightRail' | 'ferry' | 'unpriced';

export interface KmRange {
  low: number;
  expected: number;
  high: number;
}

/** One trip on one vehicle, as Opal sees it (tap on to tap off). */
export interface FareLeg {
  group: FareGroup;
  /** Distance Opal would use, as a range because it is estimated. See adapt.ts. */
  km: KmRange;
  /** Seconds since the start of the service day (the query date), as in the planner. May exceed 86400. */
  departSec: number;
  arriveSec: number;
  /** 'intercity' (NSW TrainLink) has an earlier morning peak. Default 'sydney' (Sydney Trains, Metro, bus, light rail). */
  service?: 'sydney' | 'intercity';
  /** Where the distance came from. 'table' is Opal's own rail distance table; 'estimate' is worked out from stop positions. */
  kmSource?: 'table' | 'estimate';
  /** Set when the trip starts or ends at the Domestic or International Airport station: an access fee applies on top of the fare. */
  airport?: AirportFeeKind;
  /**
   * Sydney Ferries Manly Ferry. The traveller does not tap off, so Opal counts the journey as running for 130 minutes from the
   * tap on (not 60 minutes from a tap off). Only changes how long this leg keeps a journey open.
   */
  manly?: boolean;
}

export interface FareOptions {
  /** Service date the leg times are relative to (YYYY-MM-DD). */
  date: string;
  passenger: PassengerType;
  /** Defaults to the table in force on `date`. */
  table?: FareTable;
  /** Defaults to NSW_PUBLIC_HOLIDAYS. */
  publicHolidays?: ReadonlySet<string>;
  /** Fares already charged on this Opal day (cents), so the daily cap can be applied. Default 0. */
  spentTodayCents?: number;
  /**
   * Fares already charged in this Opal week (Monday to Sunday), in cents, INCLUDING today's, so the weekly cap can be applied.
   * Default 0. Airport station access fees do not count towards it.
   */
  spentThisWeekCents?: number;
}

export interface FarePart {
  group: Exclude<FareGroup, 'unpriced'>;
  /** Zero-based band of the longest trip in this part. */
  band: number;
  period: 'peak' | 'offPeak' | 'flat';
  baseCents: number;
  transferDiscountCents: number;
  chargedCents: number;
  /** Journey number, from 0. A new journey starts when 60 minutes or more pass between tap-off and the next tap-on. */
  journey: number;
}

export interface FareEstimate {
  /** Always true. Opal's own charge may differ; see docs/opal-fares.md. */
  estimate: true;
  tableId: string;
  passenger: PassengerType;
  lowCents: number;
  expectedCents: number;
  highCents: number;
  /** True when the distance range puts the fare in more than one price. */
  uncertain: boolean;
  /** Airport station access fees for this trip, on top of the fares above and outside the daily cap. */
  airportFeeCents: number;
  /** Before the daily cap, for the expected distances. */
  rawCents: number;
  capped: boolean;
  dailyCapCents: number;
  /** The weekly cap for this passenger type, and whether it reduced this trip's fare beyond what the daily cap already did. */
  weeklyCapCents: number;
  weeklyCapped: boolean;
  journeys: number;
  parts: FarePart[];
  /** False when a leg could not be priced (for example a coach). */
  complete: boolean;
  /** Things the estimate leaves out or assumes, in plain words, for display. */
  notes: string[];
}

const DAY = 86_400;
const OPAL_DAY_START = 4 * 3600;

/** Calendar date and clock seconds for a service-day time. Service-day times are local clock time, so UTC maths is exact. */
function clockAt(date: string, sec: number): { date: string; dow: number; clockSec: number } {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const base = Date.UTC(y, m - 1, d) + Math.floor(sec / DAY) * DAY * 1000;
  const day = new Date(base);
  const iso = `${day.getUTCFullYear()}-${String(day.getUTCMonth() + 1).padStart(2, '0')}-${String(day.getUTCDate()).padStart(2, '0')}`;
  return { date: iso, dow: day.getUTCDay(), clockSec: ((sec % DAY) + DAY) % DAY };
}

/** Peak (Monday to Thursday, not a public holiday, in the peak windows) or off-peak. Friday to Sunday and holidays are off-peak all day. */
function isPeak(date: string, sec: number, service: 'sydney' | 'intercity', holidays: ReadonlySet<string>): boolean {
  const c = clockAt(date, sec);
  if (holidays.has(c.date)) return false;
  if (c.dow < 1 || c.dow > 4) return false;
  const amStart = service === 'intercity' ? 6 * 3600 : 6.5 * 3600;
  return (c.clockSec >= amStart && c.clockSec < 10 * 3600) || (c.clockSec >= 15 * 3600 && c.clockSec < 19 * 3600);
}

/** Opal day (starts 04:00): is it a Monday to Thursday that is not a public holiday? */
function capKind(date: string, sec: number, holidays: ReadonlySet<string>): 'monThu' | 'other' {
  const c = clockAt(date, sec - OPAL_DAY_START);
  if (holidays.has(c.date)) return 'other';
  return c.dow >= 1 && c.dow <= 4 ? 'monThu' : 'other';
}

function bandOf(km: number, limits: readonly number[]): number {
  let i = 0;
  while (i < limits.length && km > (limits[i] as number)) i++;
  return i;
}

function ratesFor(table: FareTable, passenger: PassengerType): RateSet {
  return passenger === 'adult' ? table.adult : table.reduced;
}

interface Segment {
  group: Exclude<FareGroup, 'unpriced'>;
  legs: FareLeg[];
  journey: number;
}

/** When a journey stops being open after this leg: 60 min after tap off, or for the Manly Ferry 130 min after tap on. */
function journeyOpenUntil(leg: FareLeg, windowSec: number, manlyWindowSec: number): number {
  return leg.manly ? leg.departSec + manlyWindowSec : leg.arriveSec + windowSec;
}

function segments(legs: FareLeg[], windowSec: number, manlyWindowSec: number): Segment[] {
  const out: Segment[] = [];
  let journey = 0;
  let prev: FareLeg | undefined;
  for (const leg of legs) {
    if (leg.group === 'unpriced') continue;
    if (prev && leg.departSec >= journeyOpenUntil(prev, windowSec, manlyWindowSec)) journey++;
    const last = out[out.length - 1];
    if (prev && last && last.journey === journey && last.group === leg.group) last.legs.push(leg);
    else out.push({ group: leg.group, legs: [leg], journey });
    prev = leg;
  }
  return out;
}

function price(segs: Segment[], pick: (leg: FareLeg) => number, o: FareOptions, table: FareTable, holidays: ReadonlySet<string>): FarePart[] {
  const rates = ratesFor(table, o.passenger);
  const discount = o.passenger === 'adult' ? table.transferDiscount.adult : table.transferDiscount.reduced;
  const parts: FarePart[] = [];
  segs.forEach((seg, i) => {
    const first = seg.legs[0] as FareLeg;
    const limits = table.bandLimitsKm[seg.group === 'rail' ? 'train' : seg.group];
    // Opal charges the highest band of any trip in an intra-modal run, once.
    const band = Math.max(...seg.legs.map((l) => bandOf(pick(l), limits)));
    let base: number;
    let period: FarePart['period'];
    if (seg.group === 'ferry') {
      base = rates.ferry[band] as number;
      period = 'flat';
    } else {
      const set: PeakOffPeak = seg.group === 'rail' ? rates.train : rates[seg.group];
      const peak = isPeak(o.date, first.departSec, first.service ?? 'sydney', holidays);
      const fares: BandFares = peak ? set.peak : set.offPeak;
      base = fares[band] as number;
      period = peak ? 'peak' : 'offPeak';
    }
    const prev = parts[i - 1];
    const changesMode = !!prev && prev.journey === seg.journey;
    const taken = changesMode ? Math.min(discount, base) : 0;
    parts.push({ group: seg.group, band, period, baseCents: base, transferDiscountCents: taken, chargedCents: base - taken, journey: seg.journey });
  });
  return parts;
}

function totalOf(parts: FarePart[]): number {
  return parts.reduce((s, p) => s + p.chargedCents, 0);
}

/**
 * Estimates what Opal will charge for one planned trip (all its transit legs), on an Opal card or contactless.
 * Legs must be in time order. Walking is not passed in.
 */
export function estimateFare(legs: FareLeg[], options: FareOptions): FareEstimate {
  const table = options.table ?? tableFor(options.date);
  const holidays = options.publicHolidays ?? NSW_PUBLIC_HOLIDAYS;
  const windowSec = table.transferWindowMin * 60;
  const sorted = [...legs].sort((a, b) => a.departSec - b.departSec);
  const segs = segments(sorted, windowSec, table.manlyTransferWindowMin * 60);
  const complete = sorted.every((l) => l.group !== 'unpriced');

  const low = price(segs, (l) => l.km.low, options, table, holidays);
  const mid = price(segs, (l) => l.km.expected, options, table, holidays);
  const high = price(segs, (l) => l.km.high, options, table, holidays);

  const firstTap = sorted[0]?.departSec ?? 0;
  const caps = options.passenger === 'gold' ? table.caps.gold : options.passenger === 'adult' ? table.caps.adult : table.caps.reduced;
  const dailyCapCents = caps[capKind(options.date, firstTap, holidays)];
  const room = Math.max(0, dailyCapCents - (options.spentTodayCents ?? 0));
  const weeklyCapCents = options.passenger === 'gold' ? table.weeklyCaps.gold : options.passenger === 'adult' ? table.weeklyCaps.adult : table.weeklyCaps.reduced;
  const weekRoom = Math.max(0, weeklyCapCents - (options.spentThisWeekCents ?? 0));
  // Caps are applied after discounts: the daily cap first, then the weekly cap on what is left to charge.
  const cap = (n: number): number => Math.min(n, room, weekRoom);
  const rawCents = totalOf(mid);
  const lowCents = cap(Math.min(totalOf(low), rawCents));
  const highCents = cap(Math.max(totalOf(high), rawCents));
  const expectedCents = cap(rawCents);

  let airportFeeCents = 0;
  let airportUnknown = false;
  for (const l of sorted) {
    if (!l.airport) continue;
    const fee = options.passenger === 'adult' ? table.airportFee.adult[l.airport] : l.airport === 'standard' ? table.airportFee.reduced.standard : undefined;
    if (fee === undefined) airportUnknown = true;
    else airportFeeCents += fee;
  }

  const afterDaily = Math.min(rawCents, room);
  const weeklyCapped = afterDaily > weekRoom;
  const notes: string[] = [
    'Estimate only. Opal may charge differently.',
  ];
  if (airportFeeCents > 0) notes.push(`Plus an airport station access fee of $${(airportFeeCents / 100).toFixed(2)} (not part of the daily cap).`);
  if (airportUnknown) notes.push('An airport station access fee applies but its amount for this fare type is not in the Opal table, so it is not included.');
  if (sorted.some((l) => l.group === 'rail' && l.kmSource === 'estimate')) notes.push('Some train distances are estimated because a station was not found in the Opal distance table.');
  if (!complete) notes.push('Some parts of this trip could not be priced and are left out.');
  if (sorted.some((l) => l.manly)) notes.push('Manly Ferry: you do not tap off, so a change within 130 minutes of tapping on counts as the same journey.');
  if (rawCents > afterDaily) notes.push('Capped at the daily maximum.');
  if (weeklyCapped) notes.push(`Capped at the weekly maximum of $${(weeklyCapCents / 100).toFixed(2)}.`);
  if (table.assumedUntil < options.date) notes.push(`Prices are from the ${table.effectiveFrom} table, which may have changed since.`);

  return {
    estimate: true,
    tableId: table.id,
    passenger: options.passenger,
    lowCents,
    expectedCents,
    highCents,
    uncertain: lowCents !== highCents,
    airportFeeCents,
    rawCents,
    capped: rawCents > room,
    dailyCapCents,
    weeklyCapCents,
    weeklyCapped,
    journeys: segs.length ? (segs[segs.length - 1] as Segment).journey + 1 : 0,
    parts: mid,
    complete,
    notes,
  };
}

export { FARE_TABLES };
