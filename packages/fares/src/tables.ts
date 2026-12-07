/**
 * Opal fare tables as data, so a new price list is a new object and the rules code never changes for a price rise.
 * Amounts are integer cents (AUD). Adult amounts are from the IPART fact sheet "Opal fares from 14 July 2025";
 * child/youth and concession amounts are identical in that sheet, so they share one set ('reduced').
 */

export type PassengerType = 'adult' | 'child' | 'concession' | 'gold';

/** Fare per distance band, lowest band first. */
export type BandFares = readonly number[];

export interface PeakOffPeak {
  peak: BandFares;
  offPeak: BandFares;
}

export interface RateSet {
  train: PeakOffPeak;
  bus: PeakOffPeak;
  lightRail: PeakOffPeak;
  /** Ferries have one fare per band at all times. */
  ferry: BandFares;
}

export interface DailyCap {
  /** Monday to Thursday that are not public holidays. */
  monThu: number;
  /** Friday, Saturday, Sunday and public holidays. */
  other: number;
}

/** Weekly cap per passenger type, cents. The Opal week runs Monday to Sunday. */
export interface WeeklyCaps {
  adult: number;
  reduced: number;
  gold: number;
}

export interface FareTable {
  id: string;
  /** First day the prices apply (YYYY-MM-DD). */
  effectiveFrom: string;
  /**
   * Last day the prices are believed to apply. NOT published by the source used: the NSW Government froze Opal fares
   * at 2025 prices for 12 months from July 2026 (Time Out Sydney, 6 July 2026), so July 2027 is an assumption.
   */
  assumedUntil: string;
  source: string;
  /** Upper limit of each band in km; the last band is everything above the final limit. A trip of exactly the limit is in the lower band. */
  bandLimitsKm: { train: readonly number[]; bus: readonly number[]; lightRail: readonly number[]; ferry: readonly number[] };
  adult: RateSet;
  reduced: RateSet;
  caps: { adult: DailyCap; reduced: DailyCap; gold: DailyCap };
  /** Taken off the fare of each trip that starts a change of mode within the transfer window. */
  transferDiscount: { adult: number; reduced: number };
  /**
   * Weekly cap (Opal week, Monday to Sunday). Applied after discounts and the daily cap. There is NO weekly travel reward:
   * TfNSW removed it on 16 October 2023 (IPART fact sheet), so nothing here models it.
   */
  weeklyCaps: WeeklyCaps;
  /** Sydney Ferries Manly Ferry (F1): no tap off, and the journey runs this many minutes from the TAP ON, not 60 from tap off. */
  manlyTransferWindowMin: number;
  /** Minutes allowed between tap-off and the next tap-on for the trips to count as one journey. */
  transferWindowMin: number;
  /**
   * Airport station access fee per trip to or from the Domestic or International Airport station, in cents. Charged on top of
   * the fare, outside the daily cap. 'reduced' has only the standard amount in the workbook; the other reduced amounts are
   * not published there, so no fee is added for them (the estimate says so).
   */
  airportFee: {
    adult: { standard: number; greenSquare: number; mascot: number; airportToAirport: number };
    reduced: { standard: number };
  };
}

export const FARE_TABLE_2025: FareTable = {
  id: 'nsw-opal-2025-07-14',
  effectiveFrom: '2025-07-14',
  assumedUntil: '2027-07-01',
  source:
    'IPART fact sheet "Opal fares from 14 July 2025"; Opal Distance Tables and Opal Fare Values workbook, sheet "Opal Fare Values 29 June 2026" ' +
    '(same prices as July 2025: confirmed); Opal fares business rules and information v1.5; freeze at 2025 prices for 12 months (Time Out Sydney, 6 July 2026)',
  bandLimitsKm: { train: [10, 20, 35, 65], bus: [3, 8], lightRail: [3, 8], ferry: [9] },
  adult: {
    train: { peak: [433, 538, 620, 828, 1066], offPeak: [303, 376, 434, 579, 746] },
    bus: { peak: [330, 449, 577], offPeak: [231, 314, 403] },
    lightRail: { peak: [330, 449, 577], offPeak: [231, 314, 403] },
    ferry: [735, 920],
  },
  reduced: {
    train: { peak: [216, 269, 310, 414, 533], offPeak: [151, 188, 217, 289, 373] },
    bus: { peak: [165, 224, 288], offPeak: [115, 156, 201] },
    lightRail: { peak: [165, 224, 288], offPeak: [115, 156, 201] },
    ferry: [367, 460],
  },
  caps: {
    adult: { monThu: 1930, other: 965 },
    reduced: { monThu: 965, other: 480 },
    gold: { monThu: 250, other: 250 },
  },
  transferDiscount: { adult: 200, reduced: 100 },
  transferWindowMin: 60,
  // Weekly caps: IPART fact sheet (no change from July 2025) and transportnsw.info Opal benefits. Gold's $17.50 is seven daily
  // caps, so it can never bind before the daily cap does.
  weeklyCaps: { adult: 5000, reduced: 2500, gold: 1750 },
  manlyTransferWindowMin: 130,
  // Workbook "Opal Fare Values 29 June 2026": Non-ALC 18.61 / 16.64, Green Square 12.74, Mascot 10.34, airport to airport 5.20.
  // Whether these are added to the fare or replace part of it is NOT stated in the workbook; business rules v1.5 says "added to".
  airportFee: {
    adult: { standard: 1861, greenSquare: 1274, mascot: 1034, airportToAirport: 520 },
    reduced: { standard: 1664 },
  },
};

/**
 * Public holidays in NSW (YYYY-MM-DD) for the days the planner is likely to be asked about.
 * Source: nsw.gov.au/about-nsw/public-holidays, read 7 December 2026. Easter Saturday and Sunday are included.
 * Extend this list each year, or pass your own set in FareOptions.
 */
export const NSW_PUBLIC_HOLIDAYS: ReadonlySet<string> = new Set([
  '2026-12-25', '2026-12-26', '2026-12-28',
  '2027-01-01', '2027-01-26', '2027-03-26', '2027-03-27', '2027-03-28', '2027-03-29', '2027-04-25', '2027-04-26',
  '2027-06-14', '2027-10-04', '2027-12-25', '2027-12-26', '2027-12-27', '2027-12-28',
]);

/** All tables the code knows. The estimator picks the latest whose effectiveFrom is on or before the travel date. */
export const FARE_TABLES: readonly FareTable[] = [FARE_TABLE_2025];

export function tableFor(date: string): FareTable {
  let best: FareTable | undefined;
  for (const t of FARE_TABLES) if (t.effectiveFrom <= date && (!best || t.effectiveFrom > best.effectiveFrom)) best = t;
  return best ?? (FARE_TABLES[0] as FareTable);
}
