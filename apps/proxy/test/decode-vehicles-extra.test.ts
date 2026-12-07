import { describe, expect, it } from 'vitest';
import { decodeVehiclePositions } from '../src/decode-vehicles';

const enc = new TextEncoder();
const varint = (n: number): number[] => {
  const out: number[] = [];
  let v = n;
  while (v >= 128) { out.push((v & 127) | 128); v = Math.floor(v / 128); }
  return [...out, v];
};
const str = (field: number, s: string) => [...varint((field << 3) | 2), s.length, ...enc.encode(s)];
const num = (field: number, n: number) => [...varint(field << 3), ...varint(n)];
const msg = (field: number, body: number[]) => [...varint((field << 3) | 2), ...varint(body.length), ...body];

describe('vehicle fields from RTTA Technical Document v3.7', () => {
  it('reads route id, stop sequence and status, congestion, location code and the prior-trip flag', () => {
    const trip = [...str(1, 'T1'), ...num(4, 0), ...str(5, 'WST_2c')];
    const descriptor = [...str(1, 'V1'), ...msg(1007, [...str(3, 'A'), ...num(4, 1), ...num(5, 2)])];
    const vehicle = [...msg(1, trip), ...num(3, 7), ...num(4, 1), ...num(6, 2), ...str(7, 'Blacktown.BN96 Loc'), ...msg(8, descriptor)];
    const feed = [...msg(2, [...str(1, '19'), ...msg(4, vehicle)])];
    const { vehicles } = decodeVehiclePositions(new Uint8Array(feed));
    expect(vehicles.get('T1')).toMatchObject({
      vehicleId: 'V1', model: 'A', routeId: 'WST_2c', scheduleRelationship: 0, stopSequence: 7, stopStatus: 'stopped',
      congestion: 2, currentStopId: 'Blacktown.BN96 Loc', performingPriorTrip: true, specialAttributes: 2,
    });
  });
});
