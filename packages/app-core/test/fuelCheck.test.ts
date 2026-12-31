import { describe, expect, it } from 'vitest';
import { fuelRequestBody, readFuelReply } from '../src/fuelCheck';

const station = (code: number, distance: number) => ({ code, name: `Station ${code}`, address: '1 Road', location: { latitude: -33.8, longitude: 151, distance } });
const price = (stationcode: number, value: number, fueltype = 'U91') => ({ stationcode, fueltype, price: value, lastupdated: '31/12/2026 08:00:00' });

describe('FuelCheck', () => {
  it('asks for one fuel around a point', () => {
    expect(JSON.parse(fuelRequestBody({ lat: -33.8, lon: 151 }, 'E10'))).toMatchObject({ fueltype: 'E10', latitude: '-33.800000', radius: '5' });
  });

  it('lists the cheapest first and leaves out other fuels and unknown stations', () => {
    const reply = { stations: [station(1, 1), station(2, 2)], prices: [price(1, 199.9), price(2, 184.5), price(2, 150, 'E10'), price(3, 100)] };
    expect(readFuelReply(JSON.stringify(reply), 'U91')!.map((s) => [s.id, s.centsPerLitre])).toEqual([['2', 184.5], ['1', 199.9]]);
  });

  it('is undefined for something that is not a price reply', () => {
    expect(readFuelReply('<html>', 'U91')).toBeUndefined();
    expect(readFuelReply('{"errorDetails":{}}', 'U91')).toBeUndefined();
  });
});
