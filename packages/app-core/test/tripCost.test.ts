import { describe, expect, it } from 'vitest';
import { compareOpalToCar, driveTripCost, tollTrade } from '../src/tripCost';

const car = { litresPer100km: 8, fuelCentsPerLitre: 200 };

describe('opal against driving', () => {
  it('prices fuel, tolls and parking, and lists what it counted', () => {
    const c = driveTripCost({ km: 25, tollsCents: 460, parkingCents: 1800 }, car);
    expect(c.fuelCents).toBe(400);
    expect(c.totalCents).toBe(400 + 460 + 1800);
    expect(c.included).toEqual(['fuel', 'tolls', 'parking']);
  });

  it('leaves running costs out unless asked for', () => {
    const withRunning = { ...car, runningCentsPerKm: 10 };
    expect(driveTripCost({ km: 25 }, withRunning).totalCents).toBe(400);
    expect(driveTripCost({ km: 25 }, { ...withRunning, includeRunning: true })).toMatchObject({ runningCents: 250, totalCents: 650 });
  });

  it('says which is cheaper and by how much, with the gaps in what was entered', () => {
    const r = compareOpalToCar(1500, { km: 25 }, car);
    expect(r).toMatchObject({ cheaper: 'car', byCents: 1100 });
    expect(r.assumptions.join(' ')).toMatch(/No tolls[\s\S]*No parking[\s\S]*depreciation/);
    expect(compareOpalToCar(300, { km: 25 }, car)).toMatchObject({ cheaper: 'opal', byCents: 100 });
    expect(compareOpalToCar(400, { km: 25 }, car).cheaper).toBe('same');
  });
});

describe('tolls as a trade', () => {
  it('words the saving and the time', () => {
    expect(tollTrade({ tollsCents: 920, seconds: 1800 }, { tollsCents: 0, seconds: 2160 })!.text).toBe('saves $9.20, adds 6 min');
    expect(tollTrade({ tollsCents: 920, seconds: 1800 }, { tollsCents: 0, seconds: 1830 })!.text).toBe('saves $9.20, about the same time');
    expect(tollTrade({ tollsCents: 0, seconds: 1800 }, { tollsCents: 0, seconds: 2000 })).toBeUndefined();
  });
});

describe('toll trade with price ranges', () => {
  const free = { tollsCents: 0, seconds: 1800 };
  it('gives the saving as a range', () => {
    expect(tollTrade({ tollsCents: 900, maxTollsCents: 1200, seconds: 1440 }, free)?.text).toBe('saves $9.00 to $12.00, adds 6 min');
  });
  it('says "up to" when the saving may be nothing', () => {
    expect(tollTrade({ tollsCents: 0, maxTollsCents: 500, seconds: 1800 }, free)?.text).toBe('saves up to $5.00, about the same time');
  });
});
