import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatSurvey, surveyVehicleFeed } from '../src/vehicle-survey';
import { WireError, parseFields } from '../src/wire';

// Standard fields written with Google's official bindings (fixtures/make-vehicles-fixture.py). The TfNSW 1007 extensions are appended
// by hand with INVENTED inner numbers, so these tests check that the survey reports what is there, not what TfNSW really uses.
const sample = new Uint8Array(readFileSync(new URL('./fixtures/sample-vehicle-positions.pb', import.meta.url)));

describe('surveyVehicleFeed', () => {
  const s = surveyVehicleFeed(sample);

  it('counts entities and vehicles, skipping entities that are not vehicles', () => {
    expect(s.entities).toBe(5);
    expect(s.vehicles).toBe(4);
    expect(s.feedTimeSec).toBe(1796601600);
  });

  it('counts which standard fields are filled', () => {
    expect(s.withTripId).toBe(3);
    expect(s.withPosition).toBe(4);
    expect(s.withTimestamp).toBe(3);
    expect(s.withOccupancy).toBe(2);
    expect(s.occupancy).toEqual({ MANY_SEATS_AVAILABLE: 1, FEW_SEATS_AVAILABLE: 1 });
  });

  it('separates a missing label from an empty one', () => {
    expect(s.withVehicleId).toBe(4);
    expect(s.withLabel).toBe(2); // A12, X1
    expect(s.withEmptyLabel).toBe(1); // the bus sent label ""
    expect(s.labelExamples).toEqual(['A12', 'X1']);
  });

  it('computes position age from the feed time, not from now', () => {
    expect(s.positionAgeSec.count).toBe(3);
    expect(s.positionAgeSec.max).toBe(70);
    expect(s.positionAgeSec.over10min).toBe(0);
    expect(s.positionAgeSec.median).toBe(20);
  });

  it('reports the consist: how many vehicles, carriage counts and the raw inner fields', () => {
    expect(s.withConsist).toBe(2);
    expect(s.carriageCounts).toEqual({ '8': 1, '4': 1 });
    const byNum = new Map(s.carriageFields.map((f) => [f.num, f]));
    expect([...byNum.keys()]).toEqual([1, 2, 3, 4, 5]);
    expect(byNum.get(1)?.wire).toBe('length-delimited');
    expect(byNum.get(1)?.examples[0]).toBe('"2300"');
    expect(byNum.get(2)?.wire).toBe('varint');
    expect(byNum.get(4)?.count).toBe(2); // the quiet flag is on car index 3 of both trains
    expect(s.carriageNameNumeric).toBe(12);
    expect(s.carriageNameOther).toBe(0);
  });

  it('reports the TfNSW vehicle descriptor and track direction as raw numbers', () => {
    expect(s.withTfnswDescriptor).toBe(2);
    expect(s.tfnswDescriptor.map((f) => f.num)).toEqual([1, 2, 3]);
    expect(s.trackDirection).toEqual({ '1': 1, '2': 1 });
    expect(s.directionVsBearing).toEqual({ '1 E': 1, '2 W': 1 });
  });

  it('lists nothing as unknown when every field is one it reads', () => {
    expect(s.otherFields).toEqual({});
  });

  it('keeps sample consists and trip ids', () => {
    expect(s.sampleConsists).toHaveLength(2);
    expect(s.sampleConsists[0].carriages).toHaveLength(8);
    expect(s.tripIds).toEqual(['A123', 'H456', 'bus-1']);
  });
});

describe('formatSurvey', () => {
  const s = surveyVehicleFeed(sample);

  it('prints the headline answers', () => {
    const text = formatSurvey('fixture', s).join('\n');
    expect(text).toContain('consist (VehiclePosition 1007): 2 vehicles (50%)');
    expect(text).toContain('4 cars x1, 8 cars x1');
    expect(text).toContain('vehicle.label present 50%, empty 1');
  });

  it('adds the timetable match rate when given trip ids', () => {
    const text = formatSurvey('fixture', s, new Set(['A123', 'other'])).join('\n');
    expect(text).toContain('trip ids matching the timetable: 1 of 3 (33%)');
  });
});

describe('zero timestamps', () => {
  const v = (n: number) => (n < 128 ? [n] : [(n & 0x7f) | 0x80, n >> 7]);
  const msg = (num: number, payload: number[]) => [(num << 3) | 2, ...v(payload.length), ...payload];
  // Feed time 1000 (header field 3), one vehicle with timestamp field 5 = 0 and one at 990.
  const vehicle = (ts: number) => msg(2, msg(4, [(5 << 3) | 0, ...v(ts)]));
  const feed = new Uint8Array([...msg(1, [(3 << 3) | 0, ...v(1000)]), ...vehicle(0), ...vehicle(990)]);
  const s = surveyVehicleFeed(feed);

  it('does not treat 0 as a real time', () => {
    expect(s.zeroTimestamp).toBe(1);
    expect(s.withTimestamp).toBe(1);
    expect(s.positionAgeSec).toEqual({ count: 1, median: 10, p90: 10, max: 10, over10min: 0 });
  });
});

describe('wire reader', () => {
  it('rejects a truncated buffer', () => {
    expect(() => surveyVehicleFeed(sample.subarray(0, sample.length - 3))).toThrow(WireError);
  });

  it('reads an empty feed', () => {
    const empty = surveyVehicleFeed(new Uint8Array(0));
    expect(empty.entities).toBe(0);
    expect(empty.positionAgeSec.count).toBe(0);
  });

  it('rejects field number 0 and group wire types', () => {
    expect(() => parseFields(new Uint8Array([0x00, 0x01]))).toThrow(WireError);
    expect(() => parseFields(new Uint8Array([0x0b]))).toThrow(WireError);
  });
});
