/**
 * Multi-person trips (v117). A party is how many people of each Opal fare type are travelling. The trip is priced once per
 * type present and multiplied by the head count, so "two adults, one senior and one youth" gets a total.
 *
 * Not modelled: each person's own daily or weekly cap (a single planned trip is priced on its own, so the caps do not bite),
 * and free travel for young children (not in the fare table; babies and toddlers are listed as not counted instead of priced).
 */
import type { Journey } from '@transit/engine';
import { estimateJourneyFare } from './adapt';
import type { FareOptions } from './fares';
import { formatCents } from './format';
import type { PassengerType } from './tables';

export const PARTY_MAX = 20;
export const PARTY_TYPES: readonly PassengerType[] = ['adult', 'child', 'concession', 'gold'];

export type PartyCounts = Partial<Record<PassengerType, number>>;

export interface PartyFareLine {
  passenger: PassengerType;
  count: number;
  eachLowCents: number;
  eachExpectedCents: number;
  eachHighCents: number;
}

export interface PartyFare {
  people: number;
  lowCents: number;
  expectedCents: number;
  highCents: number;
  uncertain: boolean;
  /** Airport station access fees for everyone, on top of the fare and not part of `display` (v199). */
  airportFeeCents: number;
  /** "$18.60", or "$15.20 to $18.60" when the distance puts the fare in two prices. */
  display: string;
  lines: PartyFareLine[];
  /** True when any person's trip has a part that could not be priced. */
  incomplete: boolean;
}

/** Keeps only whole numbers 1 to PARTY_MAX for the four known types; returns null when nothing valid is left or the total is too big. */
export function cleanParty(input: unknown): PartyCounts | null {
  if (typeof input !== 'object' || input === null) return null;
  const out: PartyCounts = {};
  let total = 0;
  for (const type of PARTY_TYPES) {
    const n = (input as Record<string, unknown>)[type];
    if (n === undefined || n === 0) continue;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > PARTY_MAX) return null;
    out[type] = n;
    total += n;
  }
  return total >= 1 && total <= PARTY_MAX ? out : null;
}

export function partySize(party: PartyCounts): number {
  return PARTY_TYPES.reduce((sum, t) => sum + (party[t] ?? 0), 0);
}

/** The estimated fare for everyone in the party, for one journey. `options.passenger` is ignored. */
export function estimatePartyFare(journey: Journey, options: Omit<FareOptions, 'passenger'>, party: PartyCounts): PartyFare {
  const lines: PartyFareLine[] = [];
  let low = 0;
  let expected = 0;
  let high = 0;
  let airportFeeCents = 0;
  let incomplete = false;
  for (const passenger of PARTY_TYPES) {
    const count = party[passenger] ?? 0;
    if (count === 0) continue;
    const est = estimateJourneyFare(journey, { ...options, passenger });
    lines.push({ passenger, count, eachLowCents: est.lowCents, eachExpectedCents: est.expectedCents, eachHighCents: est.highCents });
    low += est.lowCents * count;
    expected += est.expectedCents * count;
    high += est.highCents * count;
    airportFeeCents += est.airportFeeCents * count;
    if (!est.complete) incomplete = true;
  }
  const uncertain = low !== high;
  return {
    people: partySize(party),
    lowCents: low,
    expectedCents: expected,
    highCents: high,
    airportFeeCents,
    uncertain,
    display: uncertain ? `${formatCents(low)} to ${formatCents(high)}` : formatCents(expected),
    lines,
    incomplete,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Words to counts: "two adults, one senior and one youth are coming"
// ---------------------------------------------------------------------------------------------------------------------

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
};

const KINDS: Record<string, PassengerType> = {
  adult: 'adult', adults: 'adult', grownup: 'adult', grownups: 'adult', 'grown-up': 'adult', 'grown-ups': 'adult',
  child: 'child', children: 'child', kid: 'child', kids: 'child', youth: 'child', youths: 'child', teen: 'child', teens: 'child',
  teenager: 'child', teenagers: 'child', toddler: 'child',
  senior: 'gold', seniors: 'gold', pensioner: 'gold', pensioners: 'gold', gold: 'gold', retiree: 'gold', retirees: 'gold',
  concession: 'concession', concessions: 'concession', student: 'concession', students: 'concession',
};

/** People who are not priced (see the note at the top of this file). */
const NOT_COUNTED = new Set(['baby', 'babies', 'infant', 'infants', 'toddlers', 'preschooler', 'preschoolers']);
const SELF = new Set(['me', 'myself', 'i']);
const FILLER = new Set([
  'and', 'plus', 'with', 'are', 'is', 'am', 'will', 'be', 'coming', 'travelling', 'traveling', 'going', 'come', 'travel', 'go', 'people',
  'person', 'persons', 'of', 'us', 'the', 'total', 'in', 'party', 'also', 'then', 'too', 'for', 'there',
]);

export interface ParsedParty {
  party: PartyCounts;
  /** Words that were not understood. When not empty, the person should be asked rather than a guess priced. */
  unknown: string[];
  /** People mentioned but not priced (babies and toddlers), as the words used. */
  notCounted: string[];
}

export function parseParty(text: string): ParsedParty {
  const tokens = text.toLowerCase().replace(/\+/g, ' plus ').split(/[^a-z0-9-]+/).filter(Boolean);
  const party: PartyCounts = {};
  const unknown: string[] = [];
  const notCounted: string[] = [];
  let pending: number | undefined;
  const add = (type: PassengerType, n: number): void => {
    party[type] = (party[type] ?? 0) + n;
  };
  for (const raw of tokens) {
    const digits = /^\d+$/.test(raw) ? Number(raw) : undefined;
    if (digits !== undefined) {
      pending = digits;
      continue;
    }
    const kind = KINDS[raw];
    if (kind) {
      add(kind, pending ?? 1);
      pending = undefined;
    } else if (NOT_COUNTED.has(raw)) {
      notCounted.push(raw);
      pending = undefined;
    } else if (SELF.has(raw)) {
      add('adult', 1);
      pending = undefined;
    } else if (raw in NUMBER_WORDS) {
      pending = NUMBER_WORDS[raw];
    } else if (!FILLER.has(raw)) {
      unknown.push(raw);
    }
  }
  if (pending !== undefined && tokens.length > 0 && unknown.length === 0) unknown.push(String(pending));
  const total = partySize(party);
  if (total > PARTY_MAX) unknown.push(`more than ${PARTY_MAX} people`);
  return { party, unknown, notCounted };
}

/** "2 adults, 1 senior or pensioner, 1 child or youth": for the label under the fare. */
export function describeParty(party: PartyCounts): string {
  const names: Record<PassengerType, [string, string]> = {
    adult: ['adult', 'adults'],
    child: ['child or youth', 'children or youths'],
    concession: ['concession', 'concessions'],
    gold: ['senior or pensioner', 'seniors or pensioners'],
  };
  return PARTY_TYPES.filter((t) => (party[t] ?? 0) > 0)
    .map((t) => `${party[t]} ${(party[t] as number) === 1 ? names[t][0] : names[t][1]}`)
    .join(', ');
}

/**
 * What to tell the person after they typed who is travelling, or undefined when it was fully understood. Shared by the web
 * screen and the tests; the iPhone sheet words the same cases itself. Words that were not understood are never priced.
 */
export function partyMessage(parsed: ParsedParty): string | undefined {
  if (parsed.unknown.length > 0) return `Not understood: ${parsed.unknown.join(', ')}. Nothing was changed.`;
  const total = partySize(parsed.party);
  if (total === 0) return parsed.notCounted.length > 0 ? `Only ${parsed.notCounted.join(', ')} found, and they are not priced. Nothing was changed.` : 'Nobody found in that text. Nothing was changed.';
  if (parsed.notCounted.length > 0) return `Not priced: ${parsed.notCounted.join(', ')}. The total is for the other ${total}.`;
  return undefined;
}

/** A party with one type's count set (0 removes it, anything else is clamped to 0 to PARTY_MAX and the whole party to PARTY_MAX people). */
export function withPartyCount(party: PartyCounts, type: PassengerType, count: number): PartyCounts {
  const n = Math.max(0, Math.min(PARTY_MAX, Number.isFinite(count) ? Math.floor(count) : 0));
  const out: PartyCounts = { ...party };
  if (n === 0) delete out[type];
  else out[type] = n;
  const others = partySize(out) - (out[type] ?? 0);
  if (others + (out[type] ?? 0) > PARTY_MAX) out[type] = Math.max(0, PARTY_MAX - others);
  if (out[type] === 0) delete out[type];
  return out;
}
