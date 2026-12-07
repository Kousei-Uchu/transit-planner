import type { CarNumberFile, CarNumberRange, CarType, FleetClass, FleetFile } from './types';
import sydneyTrains from '../fleet/sydney-trains.json';
import intercity from '../fleet/intercity.json';
import metro from '../fleet/metro.json';
import carNumbers from '../fleet/car-numbers.json';

const FILES: FleetFile[] = [sydneyTrains as unknown as FleetFile, intercity as unknown as FleetFile, metro as unknown as FleetFile];

export const FLEET: FleetClass[] = FILES.flatMap(f => f.classes);
export const CAR_NUMBERS: CarNumberFile = carNumbers as unknown as CarNumberFile;

export const NO_FLEET_DETAILS = 'no fleet details for this set type';

export type FleetLookup = { found: true; fleet: FleetClass; matchedOn: string } | { found: false; message: string };

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Find a class from a model string or a class id/name. Exact match only (after case and spacing).
 * Anything else returns "no fleet details", never a guess.
 */
export function lookupFleet(text: string | undefined | null): FleetLookup {
  if (!text || !norm(text)) return { found: false, message: NO_FLEET_DETAILS };
  const t = norm(text);
  for (const f of FLEET) {
    if (norm(f.id) === t || norm(f.name) === t) return { found: true, fleet: f, matchedOn: f.name };
    for (const k of f.keys) if (k.kind !== 'trip-id-set-type' && norm(k.value) === t) return { found: true, fleet: f, matchedOn: k.value };
  }
  return { found: false, message: NO_FLEET_DETAILS };
}

/**
 * Find a class from the one-letter set type in a Sydney Trains trip id (`<set_type>` field, Real Time Train Technical Document).
 * Only letters in the fleet files are matched.
 */
export function lookupBySetType(letter: string | undefined | null): FleetLookup {
  if (!letter) return { found: false, message: NO_FLEET_DETAILS };
  const l = letter.trim().toUpperCase();
  for (const f of FLEET) for (const k of f.keys) if (k.kind === 'trip-id-set-type' && k.value === l) return { found: true, fleet: f, matchedOn: `set type ${l}` };
  return { found: false, message: NO_FLEET_DETAILS };
}

export type CarNumberLookup =
  | { found: true; fleet: FleetClass; carType: CarType; range: CarNumberRange; evidence: 'third-party' | 'third-party-corroborated' }
  | { found: false; message: string };

/**
 * Find a class and car type from a car number (for example 6301), using the third-party number blocks.
 * Whether the realtime feed's carriage `name` is a car number at all is not yet known (spec 2.2), so this is only
 * used once `check-vehicles` shows the format. Digits only: "T 45"-style set numbers are not car numbers.
 */
export function lookupByCarNumber(value: number | string | undefined | null): CarNumberLookup {
  const miss: CarNumberLookup = { found: false, message: NO_FLEET_DETAILS };
  if (value === undefined || value === null) return miss;
  const text = String(value).trim();
  if (!/^\d{3,5}$/.test(text)) return miss;
  const n = Number(text);
  for (const r of CAR_NUMBERS.ranges) {
    if (n < r.start || n > r.end) continue;
    const fleet = FLEET.find(f => f.id === r.classId);
    const carType = fleet?.carTypes.find(c => c.id === r.carTypeId);
    if (!fleet || !carType) return miss;
    return { found: true, fleet, carType, range: r, evidence: r.corroboratedBy?.length ? 'third-party-corroborated' : 'third-party' };
  }
  return miss;
}

/** Problems with the fleet data itself: used by the tests so an unsourced entry cannot ship. */
export function validateFleet(classes: FleetClass[] = FLEET, numbers: CarNumberFile = CAR_NUMBERS): string[] {
  const errs: string[] = [];
  const ids = new Set<string>();
  for (const f of classes) {
    if (ids.has(f.id)) errs.push(`${f.id}: duplicate id`);
    ids.add(f.id);
    if (!f.sources.length) errs.push(`${f.id}: no source`);
    for (const s of f.sources) if (!/^https?:\/\//.test(s.url) || !s.read) errs.push(`${f.id}: source needs url and read date`);
    const official = (p: string) => p === 'Transport for NSW' || p === 'Sydney Metro';
    if (f.evidence === 'official' && !f.sources.some(s => official(s.publisher))) errs.push(`${f.id}: marked official without a Transport for NSW source`);
    if (f.evidence === 'wiki-only' && f.sources.some(s => official(s.publisher))) errs.push(`${f.id}: marked wiki-only but has an official source`);
    const typeIds = new Set(f.carTypes.map(c => c.id));
    if (typeIds.size !== f.carTypes.length) errs.push(`${f.id}: duplicate car type id`);
    if (f.formation) for (const c of f.formation.cars) if (!typeIds.has(c)) errs.push(`${f.id}: formation uses unknown car type ${c}`);
    if (f.formation && f.formation.evidence === 'official' && !official(f.formation.source.publisher)) errs.push(`${f.id}: formation marked official from a non-official source`);
    if (f.evidence !== 'official') for (const c of f.carTypes) if (c.facilities) errs.push(`${f.id}: facilities recorded on a class without official evidence`);
  }
  if (!/^https?:\/\//.test(numbers.source.url) || !numbers.source.read) errs.push('car numbers: source needs url and read date');
  if (numbers.source.publisher === 'Transport for NSW' || numbers.source.publisher === 'Sydney Metro') errs.push('car numbers: list must not be presented as official');
  const sorted = [...numbers.ranges].sort((a, b) => a.start - b.start);
  sorted.forEach((r, i) => {
    const cls = classes.find(f => f.id === r.classId);
    if (!cls) errs.push(`car numbers ${r.start}-${r.end}: unknown class ${r.classId}`);
    else if (!cls.carTypes.some(c => c.id === r.carTypeId)) errs.push(`car numbers ${r.start}-${r.end}: unknown car type ${r.carTypeId} in ${r.classId}`);
    if (r.start > r.end) errs.push(`car numbers ${r.start}-${r.end}: start after end`);
    const prev = sorted[i - 1];
    if (prev && r.start <= prev.end) errs.push(`car numbers ${r.start}-${r.end}: overlaps ${prev.start}-${prev.end}`);
  });
  return errs;
}
