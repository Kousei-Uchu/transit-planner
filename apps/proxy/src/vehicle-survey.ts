import { asPrintable, fixed32AsFloat, fixed64AsDouble, parseFields, tryParseFields, type WireField } from './wire';

/**
 * Surveys a GTFS-Realtime VehiclePosition feed to answer the open questions in docs/vehicle-features.md section 2.2:
 * which fields are really filled, what labels and carriage names look like, how many carriages, what the TfNSW extensions carry.
 *
 * Standard GTFS-Realtime field numbers are used by name (FeedEntity.vehicle = 4, VehiclePosition: trip 1, position 2, timestamp 5,
 * stop_id 7, vehicle 8, occupancy_status 9; VehicleDescriptor: id 1, label 2; Position: lat 1, lon 2, bearing 3, speed 5). The TfNSW
 * extensions (field 1007 on VehiclePosition, VehicleDescriptor and Position) are NOT decoded by assumed inner numbers: their inner
 * fields are reported raw, as "field N: wire type, how often, examples", for a human to match against the portal's proto file.
 */

export const VEHICLE_EXTENSION = 1007;

export interface FieldSummary {
  num: number;
  wire: string;
  count: number;
  examples: string[];
  /** Nested message summary when the payload parses cleanly as one. */
  nested?: FieldSummary[];
}

export interface VehicleSurvey {
  feedTimeSec?: number;
  entities: number;
  vehicles: number;
  withTripId: number;
  withPosition: number;
  withTimestamp: number;
  withVehicleId: number;
  withLabel: number;
  withEmptyLabel: number;
  withOccupancy: number;
  occupancy: Record<string, number>;
  /** VehicleDescriptor field 1007 present, and what is inside it. */
  withTfnswDescriptor: number;
  tfnswDescriptor: FieldSummary[];
  /** Position field 1007 (track direction) values, as raw numbers. */
  trackDirection: Record<string, number>;
  /** VehiclePosition field 1007 (consist): vehicles that have one, carriage count histogram, raw inner fields. */
  withConsist: number;
  carriageCounts: Record<string, number>;
  carriageFields: FieldSummary[];
  /** Carriage strings that are all digits (could be car numbers), versus other text. */
  carriageNameNumeric: number;
  carriageNameOther: number;
  /** Position age: feed header time minus the vehicle timestamp. */
  positionAgeSec: { count: number; median?: number; p90?: number; max?: number; over10min: number };
  /** Vehicles whose timestamp field is present but 0 (not a real time). Counted in neither withTimestamp nor the age figures. */
  zeroTimestamp: number;
  /** For vehicles with both a bearing and a track direction: "<dir> <compass octant>" counts. */
  directionVsBearing: Record<string, number>;
  tripIdExamples: string[];
  labelExamples: string[];
  vehicleIdExamples: string[];
  /** Field numbers seen at each message level that this survey does not read by name (to spot new extensions). */
  otherFields: Record<string, number[]>;
  /** The first few consists, as raw fields per carriage. */
  sampleConsists: { tripId: string; label: string; carriages: string[] }[];
  /** Trip ids, for matching against the timetable. */
  tripIds: string[];
}

const OCCUPANCY = ['EMPTY', 'MANY_SEATS_AVAILABLE', 'FEW_SEATS_AVAILABLE', 'STANDING_ROOM_ONLY', 'CRUSHED_STANDING_ROOM_ONLY', 'FULL', 'NOT_ACCEPTING_PASSENGERS'];
const OCTANTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

function bump(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function text(bytes: Uint8Array | undefined): string | undefined {
  return bytes ? new TextDecoder().decode(bytes) : undefined;
}

function describeValue(field: WireField): string {
  if (field.wire === 0) return String(field.varint);
  if (field.wire === 5 && field.fixed) return `f32 ${fixed32AsFloat(field.fixed).toPrecision(6)}`;
  if (field.wire === 1 && field.fixed) return `f64 ${fixed64AsDouble(field.fixed).toPrecision(8)}`;
  const printable = field.bytes ? asPrintable(field.bytes) : undefined;
  if (printable !== undefined) return JSON.stringify(printable.length > 40 ? `${printable.slice(0, 40)}…` : printable);
  return `bytes(${field.bytes?.length ?? 0})`;
}

const WIRE_NAMES: Record<number, string> = { 0: 'varint', 1: 'fixed64', 2: 'length-delimited', 5: 'fixed32' };

/** Groups the fields of many messages by number, with example values and (depth permitting) the inner fields of nested messages. */
export function summariseFields(messages: WireField[][], depth = 2, maxExamples = 4): FieldSummary[] {
  const byNum = new Map<number, { wire: number; count: number; values: Set<string>; payloads: Uint8Array[] }>();
  for (const fields of messages) {
    for (const field of fields) {
      let entry = byNum.get(field.num);
      if (!entry) {
        entry = { wire: field.wire, count: 0, values: new Set(), payloads: [] };
        byNum.set(field.num, entry);
      }
      entry.count += 1;
      if (entry.values.size < maxExamples) entry.values.add(describeValue(field));
      if (field.wire === 2 && field.bytes && entry.payloads.length < 200) entry.payloads.push(field.bytes);
    }
  }
  return [...byNum.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([num, entry]) => {
      const summary: FieldSummary = { num, wire: WIRE_NAMES[entry.wire] ?? String(entry.wire), count: entry.count, examples: [...entry.values] };
      if (entry.wire === 2 && depth > 0 && entry.payloads.length > 0 && entry.payloads.every((p) => asPrintable(p) === undefined)) {
        const parsed = entry.payloads.map((p) => tryParseFields(p));
        if (parsed.every((p): p is WireField[] => p !== undefined && p.length > 0)) summary.nested = summariseFields(parsed, depth - 1, maxExamples);
      }
      return summary;
    });
}

function percentile(sorted: number[], p: number): number | undefined {
  if (sorted.length === 0) return undefined;
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}

function noteOther(map: Record<string, Set<number>>, level: string, fields: WireField[], known: number[]): void {
  for (const field of fields) if (!known.includes(field.num)) (map[level] ??= new Set()).add(field.num);
}

export function surveyVehicleFeed(bytes: Uint8Array): VehicleSurvey {
  const feed = parseFields(bytes);
  const survey: VehicleSurvey = {
    entities: 0, vehicles: 0, withTripId: 0, withPosition: 0, withTimestamp: 0, withVehicleId: 0, withLabel: 0, withEmptyLabel: 0,
    withOccupancy: 0, occupancy: {}, withTfnswDescriptor: 0, tfnswDescriptor: [], trackDirection: {}, withConsist: 0, carriageCounts: {},
    carriageFields: [], carriageNameNumeric: 0, carriageNameOther: 0, positionAgeSec: { count: 0, over10min: 0 }, zeroTimestamp: 0, directionVsBearing: {},
    tripIdExamples: [], labelExamples: [], vehicleIdExamples: [], otherFields: {}, sampleConsists: [], tripIds: [],
  };
  const other: Record<string, Set<number>> = {};
  const descriptors: WireField[][] = [];
  const carriages: WireField[][] = [];
  const ages: number[] = [];

  const header = feed.find((f) => f.num === 1 && f.bytes);
  if (header?.bytes) {
    const ts = parseFields(header.bytes).find((f) => f.num === 3 && f.wire === 0);
    if (ts) survey.feedTimeSec = ts.varint;
  }

  for (const entity of feed.filter((f) => f.num === 2 && f.bytes)) {
    survey.entities += 1;
    const entityFields = parseFields(entity.bytes as Uint8Array);
    noteOther(other, 'FeedEntity', entityFields, [1, 2, 3, 4, 5, 6]);
    const vehicleField = entityFields.find((f) => f.num === 4 && f.bytes);
    if (!vehicleField?.bytes) continue;
    survey.vehicles += 1;
    const vp = parseFields(vehicleField.bytes);
    noteOther(other, 'VehiclePosition', vp, [1, 2, 3, 4, 5, 6, 7, 8, 9, VEHICLE_EXTENSION]);

    const trip = vp.find((f) => f.num === 1 && f.bytes);
    let tripId = '';
    if (trip?.bytes) {
      const tf = parseFields(trip.bytes);
      noteOther(other, 'TripDescriptor', tf, [1, 2, 3, 4, 5]);
      tripId = text(tf.find((f) => f.num === 1 && f.bytes)?.bytes) ?? '';
    }
    if (tripId) {
      survey.withTripId += 1;
      survey.tripIds.push(tripId);
      if (survey.tripIdExamples.length < 6) survey.tripIdExamples.push(tripId);
    }

    let bearing: number | undefined;
    let direction: number | undefined;
    const position = vp.find((f) => f.num === 2 && f.bytes);
    if (position?.bytes) {
      survey.withPosition += 1;
      const pf = parseFields(position.bytes);
      noteOther(other, 'Position', pf, [1, 2, 3, 4, 5, VEHICLE_EXTENSION]);
      const b = pf.find((f) => f.num === 3 && f.fixed);
      if (b?.fixed) bearing = fixed32AsFloat(b.fixed);
      const d = pf.find((f) => f.num === VEHICLE_EXTENSION && f.wire === 0);
      if (d) {
        direction = d.varint;
        bump(survey.trackDirection, String(d.varint));
      }
    }
    if (bearing !== undefined && direction !== undefined && Number.isFinite(bearing)) {
      const octant = OCTANTS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];
      bump(survey.directionVsBearing, `${direction} ${octant}`);
    }

    const ts = vp.find((f) => f.num === 5 && f.wire === 0);
    if (ts?.varint === 0) survey.zeroTimestamp += 1;
    else if (ts?.varint !== undefined) {
      survey.withTimestamp += 1;
      if (survey.feedTimeSec !== undefined) ages.push(survey.feedTimeSec - ts.varint);
    }

    const occ = vp.find((f) => f.num === 9 && f.wire === 0);
    if (occ?.varint !== undefined) {
      survey.withOccupancy += 1;
      bump(survey.occupancy, OCCUPANCY[occ.varint] ?? `unknown(${occ.varint})`);
    }

    let label = '';
    const vehicle = vp.find((f) => f.num === 8 && f.bytes);
    if (vehicle?.bytes) {
      const vf = parseFields(vehicle.bytes);
      noteOther(other, 'VehicleDescriptor', vf, [1, 2, 3, VEHICLE_EXTENSION]);
      const id = text(vf.find((f) => f.num === 1 && f.bytes)?.bytes);
      const lab = vf.find((f) => f.num === 2 && f.bytes);
      if (id) {
        survey.withVehicleId += 1;
        if (survey.vehicleIdExamples.length < 6) survey.vehicleIdExamples.push(id);
      }
      if (lab) {
        label = text(lab.bytes) ?? '';
        if (label) {
          survey.withLabel += 1;
          if (survey.labelExamples.length < 8 && !survey.labelExamples.includes(label)) survey.labelExamples.push(label);
        } else survey.withEmptyLabel += 1;
      }
      const tfnsw = vf.find((f) => f.num === VEHICLE_EXTENSION && f.bytes);
      if (tfnsw?.bytes) {
        survey.withTfnswDescriptor += 1;
        const inner = tryParseFields(tfnsw.bytes);
        if (inner && descriptors.length < 500) descriptors.push(inner);
      }
    }

    const consist = vp.filter((f) => f.num === VEHICLE_EXTENSION && f.wire === 2 && f.bytes);
    if (consist.length > 0) {
      survey.withConsist += 1;
      bump(survey.carriageCounts, String(consist.length));
      const rows: string[] = [];
      for (const car of consist) {
        const cf = tryParseFields(car.bytes as Uint8Array);
        if (!cf) continue;
        if (carriages.length < 2000) carriages.push(cf);
        for (const field of cf) {
          const printable = field.bytes ? asPrintable(field.bytes) : undefined;
          if (printable !== undefined) {
            if (/^\d+$/.test(printable)) survey.carriageNameNumeric += 1;
            else survey.carriageNameOther += 1;
          }
        }
        if (survey.sampleConsists.length < 3) rows.push(cf.map((f) => `${f.num}=${describeValue(f)}`).join(' '));
      }
      if (survey.sampleConsists.length < 3) survey.sampleConsists.push({ tripId, label, carriages: rows });
    }
  }

  ages.sort((a, b) => a - b);
  survey.positionAgeSec = { count: ages.length, median: percentile(ages, 0.5), p90: percentile(ages, 0.9), max: ages[ages.length - 1], over10min: ages.filter((a) => a > 600).length };
  survey.tfnswDescriptor = summariseFields(descriptors);
  survey.carriageFields = summariseFields(carriages);
  for (const [level, numbers] of Object.entries(other)) survey.otherFields[level] = [...numbers].sort((a, b) => a - b);
  return survey;
}

function formatSummary(items: FieldSummary[], indent: string): string[] {
  const lines: string[] = [];
  for (const item of items) {
    lines.push(`${indent}field ${item.num}: ${item.wire}, ${item.count}x, e.g. ${item.examples.join(' | ')}`);
    if (item.nested) lines.push(...formatSummary(item.nested, `${indent}    `));
  }
  return lines;
}

const pct = (n: number, d: number): string => (d === 0 ? 'n/a' : `${Math.round((n / d) * 100)}%`);

/** Human-readable report. `timetableTripIds` (optional) adds the trip id match rate. */
export function formatSurvey(name: string, s: VehicleSurvey, timetableTripIds?: ReadonlySet<string>): string[] {
  const lines: string[] = [`== ${name}`];
  lines.push(`  entities ${s.entities}, vehicles ${s.vehicles}; trip id ${pct(s.withTripId, s.vehicles)}, position ${pct(s.withPosition, s.vehicles)}, timestamp ${pct(s.withTimestamp, s.vehicles)}, occupancy ${pct(s.withOccupancy, s.vehicles)}`);
  lines.push(`  vehicle.id ${pct(s.withVehicleId, s.vehicles)} (e.g. ${s.vehicleIdExamples.join(', ') || 'none'})`);
  lines.push(`  vehicle.label present ${pct(s.withLabel, s.vehicles)}, empty ${s.withEmptyLabel} (e.g. ${s.labelExamples.join(', ') || 'none'})`);
  lines.push(`  trip id examples: ${s.tripIdExamples.join(', ') || 'none'}`);
  if (timetableTripIds) {
    const matched = s.tripIds.filter((id) => timetableTripIds.has(id)).length;
    lines.push(`  trip ids matching the timetable: ${matched} of ${s.tripIds.length} (${pct(matched, s.tripIds.length)})`);
  }
  if (Object.keys(s.occupancy).length > 0) lines.push(`  occupancy: ${Object.entries(s.occupancy).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  const age = s.positionAgeSec;
  if (s.zeroTimestamp > 0) lines.push(`  timestamp field present but 0 on ${s.zeroTimestamp} vehicles (ignored for age)`);
  if (age.count > 0) lines.push(`  position age (feed time minus vehicle time): median ${age.median} s, p90 ${age.p90} s, max ${age.max} s; ${age.over10min} older than 10 min`);
  lines.push(`  TfNSW vehicle descriptor (VehicleDescriptor 1007): ${s.withTfnswDescriptor} vehicles`);
  lines.push(...formatSummary(s.tfnswDescriptor, '    '));
  lines.push(`  track direction (Position 1007, raw numbers): ${Object.entries(s.trackDirection).map(([k, v]) => `${k} x${v}`).join(', ') || 'none'}`);
  if (Object.keys(s.directionVsBearing).length > 0) lines.push(`  track direction vs bearing: ${Object.entries(s.directionVsBearing).sort().map(([k, v]) => `${k} x${v}`).join(', ')}`);
  lines.push(`  consist (VehiclePosition 1007): ${s.withConsist} vehicles (${pct(s.withConsist, s.vehicles)}); carriages per consist: ${Object.entries(s.carriageCounts).map(([k, v]) => `${k} cars x${v}`).join(', ') || 'none'}`);
  if (s.withConsist > 0) {
    lines.push('  carriage inner fields (numbers are TfNSW\'s; match them to the proto from the portal):');
    lines.push(...formatSummary(s.carriageFields, '    '));
    lines.push(`  carriage text values: ${s.carriageNameNumeric} all digits (possible car numbers), ${s.carriageNameOther} other text`);
    for (const sample of s.sampleConsists) {
      lines.push(`  sample: trip ${sample.tripId || '?'}, label ${sample.label || '?'}`);
      for (const car of sample.carriages) lines.push(`    ${car}`);
    }
  }
  for (const [level, numbers] of Object.entries(s.otherFields)) lines.push(`  other fields seen in ${level}: ${numbers.join(', ')}`);
  return lines;
}
