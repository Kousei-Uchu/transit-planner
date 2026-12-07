/** How well an entry is backed. Official page wins over a wiki; the difference is recorded in `notes`. */
export type Evidence = 'official' | 'wiki-only';

export interface Range { min: number; max: number }

export interface FleetSource {
  /** Page the facts came from. */
  url: string;
  title: string;
  publisher: 'Transport for NSW' | 'Sydney Metro' | 'Wikipedia' | 'NSW Trains Wiki' | 'Other';
  /** Date the page was read (YYYY-MM-DD). */
  read: string;
  /** Page last-modified date as the page states it, if it states one. */
  pageModified?: string;
  /** Licence or reuse caution for the source, when there is one. */
  licenseNote?: string;
}

/**
 * Facts about one car type that the source states for that car. Every field is optional:
 * absent means "not stated", never "no". `toilet: 'none'` and `quiet: false` are used only where the page says so.
 */
export interface CarFacilities {
  toilet?: 'none' | 'present' | 'accessible';
  /** Luggage rack count as the source gives it. */
  luggageRack?: number;
  /** Bike rack count as the source gives it. */
  bikeRack?: number;
  quiet?: boolean;
}

/** One kind of car in a set, as TfNSW names it, with the figures its page gives. */
export interface CarType {
  /** Key used by `formation`. */
  id: string;
  /** Name exactly as the source page gives it, for example "Trailer driving carriage". */
  name: string;
  /** True when the source names the car as the driving (cab) car. Absent when the source does not say. */
  cab?: boolean;
  seats?: number | Range;
  /** Per-car facilities, only where a source states them for this car type. See `CarFacilities`. */
  facilities?: CarFacilities;
  /** Number of this car type across the whole fleet at the time of the page. */
  fleetCount?: number | string;
  weightTonnes?: number | Range;
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
}

/**
 * Per-car facility we are allowed to state. `true`/`false` only when a source says so;
 * a page that merely does not list a feature does NOT mean `false`, so the default is `undefined` (unknown).
 */
export interface FleetClass {
  /** Stable id, for example "waratah". */
  id: string;
  name: string;
  operator: 'Sydney Trains' | 'NSW TrainLink' | 'Sydney Metro';
  /** Who ran it can change between sources; this field is not used for matching. */
  builder?: string;
  introduced?: string;
  carTypes: CarType[];
  /**
   * Car order as car type ids from one end to the other, when a source states it.
   * Absent when no source read so far gives it. Which end is the front is NOT recorded here (see spec 4.2).
   */
  formation?: { cars: string[]; evidence: Evidence; source: FleetSource };
  /** Features TfNSW lists for the class, in its words. These apply to the class, not to a particular car. */
  features: string[];
  /** Keys the realtime feed may use for this class. Each carries its own source. */
  keys: { kind: 'trip-id-set-type' | 'model-string' | 'label-prefix'; value: string; source: FleetSource; confirmedInFeed: boolean }[];
  evidence: Evidence;
  /** Where the figures and features come from. At least one. */
  sources: FleetSource[];
  /** Differences between sources, gaps and cautions. */
  notes: string[];
}

export interface FleetFile {
  schema: 1;
  generated: string;
  classes: FleetClass[];
}

/** One block of car numbers from a third-party list. Allocations, not proof that every number was built. */
export interface CarNumberRange {
  classId: string;
  carTypeId: string;
  start: number;
  end: number;
  /** The code the third-party list uses for this block. */
  listCode: string;
  /** False where the list itself marks the block unconfirmed. */
  confirmed: boolean;
  note?: string;
  /** Independent sources that agree with this block. */
  corroboratedBy?: FleetSource[];
}

export interface CarNumberFile {
  schema: 1;
  generated: string;
  /** Where the blocks came from. Never official. */
  source: FleetSource;
  ranges: CarNumberRange[];
  /** Blocks in the list that were deliberately not imported, with the reason. */
  notImported: string[];
}
