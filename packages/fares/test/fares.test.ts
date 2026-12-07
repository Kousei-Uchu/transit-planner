/**
 * Golden tests. Every expected number below was worked out by hand from the published fare table
 * (IPART fact sheet, Opal fares from 14 July 2025) and the Opal fares business rules v1.5. They are NOT produced
 * by the code under test. Amounts are in cents.
 *
 * Reference dates (2026): Mon 7 Dec, Tue 8 Dec, Thu 10 Dec, Fri 11 Dec, Sat 12 Dec, Sun 13 Dec, Fri 25 Dec, Mon 28 Dec.
 */
import { describe, expect, it } from 'vitest';
import { estimateFare, FARE_TABLE_2025, type FareLeg, type FareOptions } from '../src';

const h = (hh: number, mm = 0, ss = 0): number => hh * 3600 + mm * 60 + ss;
const exact = (km: number) => ({ low: km, expected: km, high: km });

function leg(group: FareLeg['group'], km: number, depart: number, durationMin = 20, extra: Partial<FareLeg> = {}): FareLeg {
  return { group, km: exact(km), departSec: depart, arriveSec: depart + durationMin * 60, ...extra };
}
const opts = (date: string, extra: Partial<FareOptions> = {}): FareOptions => ({ date, passenger: 'adult', ...extra });
const total = (legs: FareLeg[], o: FareOptions): number => estimateFare(legs, o).expectedCents;

describe('single trips, adult, weekday (Tue 8 Dec 2026)', () => {
  it('train bands in the AM peak', () => {
    const bands: [number, number][] = [[5, 433], [12, 538], [30, 620], [50, 828], [80, 1066]];
    for (const [km, cents] of bands) expect(total([leg('rail', km, h(8))], opts('2026-12-08'))).toBe(cents);
  });
  it('train bands off-peak (30 percent off)', () => {
    const bands: [number, number][] = [[5, 303], [12, 376], [30, 434], [50, 579], [80, 746]];
    for (const [km, cents] of bands) expect(total([leg('rail', km, h(11))], opts('2026-12-08'))).toBe(cents);
  });
  it('bus and light rail, peak then off-peak', () => {
    for (const group of ['bus', 'lightRail'] as const) {
      expect(total([leg(group, 2, h(7))], opts('2026-12-08'))).toBe(330);
      expect(total([leg(group, 5, h(7))], opts('2026-12-08'))).toBe(449);
      expect(total([leg(group, 9, h(7))], opts('2026-12-08'))).toBe(577);
      expect(total([leg(group, 2, h(12))], opts('2026-12-08'))).toBe(231);
      expect(total([leg(group, 5, h(12))], opts('2026-12-08'))).toBe(314);
      expect(total([leg(group, 9, h(12))], opts('2026-12-08'))).toBe(403);
    }
  });
  it('ferries have no off-peak discount', () => {
    expect(total([leg('ferry', 5, h(8))], opts('2026-12-08'))).toBe(735);
    expect(total([leg('ferry', 5, h(12))], opts('2026-12-08'))).toBe(735);
    expect(total([leg('ferry', 12, h(8))], opts('2026-12-08'))).toBe(920);
  });
  it('band edges: exactly 10 km is band 1, just over is band 2', () => {
    expect(total([leg('rail', 10, h(8))], opts('2026-12-08'))).toBe(433);
    expect(total([leg('rail', 10.01, h(8))], opts('2026-12-08'))).toBe(538);
    expect(total([leg('bus', 3, h(8))], opts('2026-12-08'))).toBe(330);
    expect(total([leg('bus', 3.01, h(8))], opts('2026-12-08'))).toBe(449);
    expect(total([leg('ferry', 9, h(8))], opts('2026-12-08'))).toBe(735);
    expect(total([leg('ferry', 9.01, h(8))], opts('2026-12-08'))).toBe(920);
    expect(total([leg('rail', 65, h(8))], opts('2026-12-08'))).toBe(828);
    expect(total([leg('rail', 65.01, h(8))], opts('2026-12-08'))).toBe(1066);
  });
});

describe('peak windows', () => {
  const at = (sec: number, extra: Partial<FareLeg> = {}) => total([leg('rail', 12, sec, 20, extra)], opts('2026-12-08'));
  it('Sydney Trains, Metro, bus, light rail: peak 06:30 to 09:59:59 and 15:00 to 18:59:59', () => {
    expect(at(h(6, 29, 59))).toBe(376);
    expect(at(h(6, 30))).toBe(538);
    expect(at(h(9, 59, 59))).toBe(538);
    expect(at(h(10))).toBe(376);
    expect(at(h(14, 59, 59))).toBe(376);
    expect(at(h(15))).toBe(538);
    expect(at(h(18, 59, 59))).toBe(538);
    expect(at(h(19))).toBe(376);
  });
  it('intercity (NSW TrainLink) peak starts at 06:00', () => {
    expect(at(h(6, 15), { service: 'intercity' })).toBe(538);
    expect(at(h(5, 59, 59), { service: 'intercity' })).toBe(376);
    expect(at(h(6, 15), { service: 'sydney' })).toBe(376);
  });
});

describe('day types', () => {
  it('Mon to Thu have peak fares; Fri, Sat, Sun are off-peak all day', () => {
    expect(total([leg('rail', 12, h(8))], opts('2026-12-07'))).toBe(538); // Mon
    expect(total([leg('rail', 12, h(8))], opts('2026-12-10'))).toBe(538); // Thu
    expect(total([leg('rail', 12, h(8))], opts('2026-12-11'))).toBe(376); // Fri
    expect(total([leg('rail', 12, h(8))], opts('2026-12-12'))).toBe(376); // Sat
    expect(total([leg('rail', 12, h(8))], opts('2026-12-13'))).toBe(376); // Sun
  });
  it('a public holiday on a Monday is off-peak all day', () => {
    const holidays = new Set(['2026-12-28']);
    expect(total([leg('rail', 12, h(8))], opts('2026-12-28', { publicHolidays: new Set() }))).toBe(538); // not told about the holiday
    expect(total([leg('rail', 12, h(8))], opts('2026-12-28', { publicHolidays: holidays }))).toBe(376);
    expect(total([leg('rail', 12, h(8))], opts('2026-12-28'))).toBe(376); // the built-in NSW list knows 28 Dec 2026
  });
  it('times past midnight belong to the next calendar day', () => {
    // Thu 10 Dec 23:30 service-day clock + 1 h = Fri 00:30 calendar: off-peak. Tap-on at 25:00 = Fri 01:00.
    expect(total([leg('rail', 12, h(25))], opts('2026-12-10'))).toBe(376);
    // Sun 13 Dec service day, 24:10 is Mon 14 Dec 00:10, still before 06:30, off-peak anyway.
    expect(total([leg('rail', 12, h(24, 10))], opts('2026-12-13'))).toBe(376);
    // Sun 13 Dec service day, 30:45 = Mon 14 Dec 06:45: Monday AM peak.
    expect(total([leg('rail', 12, h(30, 45))], opts('2026-12-13'))).toBe(538);
  });
});

describe('transfers', () => {
  it('train then bus within 60 minutes: $2 off the second fare (adult)', () => {
    const legs = [leg('rail', 12, h(8), 20), leg('bus', 2, h(8, 40), 10)];
    const r = estimateFare(legs, opts('2026-12-08'));
    expect(r.expectedCents).toBe(538 + (330 - 200));
    expect(r.parts.map((p) => p.transferDiscountCents)).toEqual([0, 200]);
    expect(r.journeys).toBe(1);
  });
  it('the discount cannot take a fare below zero', () => {
    // Off-peak short bus is $2.31, discount $2.00, leaves 31 cents; a child off-peak short bus $1.15, discount $1.00, 15 cents.
    const adult = [leg('rail', 12, h(11), 20), leg('bus', 2, h(11, 30), 10)];
    expect(total(adult, opts('2026-12-08'))).toBe(376 + 31);
    const child = [leg('rail', 12, h(11), 20), leg('bus', 2, h(11, 30), 10)];
    expect(total(child, opts('2026-12-08', { passenger: 'child' }))).toBe(188 + 15);
  });
  it('two changes of mode: the discount applies each time', () => {
    const legs = [leg('bus', 2, h(8), 10), leg('rail', 12, h(8, 20), 20), leg('ferry', 5, h(8, 50), 15)];
    // bus 330, rail 538 - 200, ferry 735 - 200
    expect(total(legs, opts('2026-12-08'))).toBe(330 + 338 + 535);
  });
  it('a gap of 60 minutes or more starts a new journey: no discount', () => {
    const legs = [leg('rail', 12, h(8), 20), leg('bus', 2, h(9, 20), 10)]; // tap-off 08:20, tap-on 09:20 = exactly 60 min
    const r = estimateFare(legs, opts('2026-12-08'));
    expect(r.journeys).toBe(2);
    expect(r.expectedCents).toBe(538 + 330);
    const close = [leg('rail', 12, h(8), 20), leg('bus', 2, h(9, 19, 59), 10)];
    expect(estimateFare(close, opts('2026-12-08')).journeys).toBe(1);
  });
  it('train and metro are one intra-modal group', () => {
    const legs = [leg('rail', 5, h(8), 10), leg('rail', 12, h(8, 15), 20)];
    expect(total(legs, opts('2026-12-08'))).toBe(538); // pays the highest band once
  });
});

describe('intra-modal journeys pay the highest band once', () => {
  it('bus band 2 then band 3 within 60 minutes: pay the difference', () => {
    const legs = [leg('bus', 5, h(8), 15), leg('bus', 9, h(8, 30), 15)];
    expect(total(legs, opts('2026-12-08'))).toBe(577);
  });
  it('bus band 3 then band 1: no extra charge', () => {
    const legs = [leg('bus', 9, h(8), 15), leg('bus', 2, h(8, 30), 15)];
    expect(total(legs, opts('2026-12-08'))).toBe(577);
  });
  it('bus, train, bus: the second bus is a new intermodal fare, with its own discount', () => {
    const legs = [leg('bus', 2, h(8), 10), leg('rail', 12, h(8, 20), 20), leg('bus', 2, h(8, 50), 10)];
    expect(total(legs, opts('2026-12-08'))).toBe(330 + 338 + 130);
  });
});

describe('other passengers', () => {
  it('child/youth and concession pay the published half fares', () => {
    for (const passenger of ['child', 'concession'] as const) {
      expect(total([leg('rail', 12, h(8))], opts('2026-12-08', { passenger }))).toBe(269);
      expect(total([leg('rail', 12, h(11))], opts('2026-12-08', { passenger }))).toBe(188);
      expect(total([leg('bus', 5, h(8))], opts('2026-12-08', { passenger }))).toBe(224);
      expect(total([leg('ferry', 12, h(8))], opts('2026-12-08', { passenger }))).toBe(460);
    }
  });
  it('their transfer discount is $1', () => {
    const legs = [leg('rail', 12, h(8), 20), leg('bus', 2, h(8, 40), 10)];
    expect(total(legs, opts('2026-12-08', { passenger: 'concession' }))).toBe(269 + (165 - 100));
  });
  it('Gold Opal uses concession fares and the $2.50 daily cap', () => {
    expect(total([leg('rail', 12, h(11))], opts('2026-12-08', { passenger: 'gold' }))).toBe(188);
    expect(total([leg('rail', 80, h(8))], opts('2026-12-08', { passenger: 'gold' }))).toBe(250);
  });
});

describe('daily caps', () => {
  it('Mon to Thu adult cap is $19.30; the day so far is taken into account', () => {
    const r = estimateFare([leg('rail', 12, h(17))], opts('2026-12-08', { spentTodayCents: 1800 }));
    expect(r.expectedCents).toBe(130);
    expect(r.capped).toBe(true);
    expect(r.dailyCapCents).toBe(1930);
    expect(total([leg('rail', 12, h(17))], opts('2026-12-08', { spentTodayCents: 1930 }))).toBe(0);
    expect(estimateFare([leg('rail', 12, h(17))], opts('2026-12-08', { spentTodayCents: 100 })).capped).toBe(false);
  });
  it('Fri, Sat, Sun and public holiday cap is $9.65', () => {
    expect(estimateFare([leg('rail', 12, h(11))], opts('2026-12-12', { spentTodayCents: 700 })).expectedCents).toBe(265);
    expect(estimateFare([leg('rail', 12, h(11))], opts('2026-12-12', { spentTodayCents: 700 })).dailyCapCents).toBe(965);
  });
  it('one long multi-mode journey can hit the weekend cap by itself', () => {
    const legs = [leg('ferry', 12, h(10), 30), leg('rail', 12, h(10, 40), 20)];
    // 920 + (376 - 200) = 1096, capped at 965 on a Saturday
    const r = estimateFare(legs, opts('2026-12-12'));
    expect(r.rawCents).toBe(1096);
    expect(r.expectedCents).toBe(965);
  });
  it('child cap is $9.65 Mon to Thu and $4.80 other days', () => {
    expect(estimateFare([leg('rail', 80, h(8))], opts('2026-12-12', { passenger: 'child', spentTodayCents: 400 })).expectedCents).toBe(80);
    expect(estimateFare([leg('rail', 80, h(8))], opts('2026-12-08', { passenger: 'child', spentTodayCents: 900 })).expectedCents).toBe(65);
  });
  it('the Opal day starts at 04:00: 02:00 Friday still counts toward Thursday (cap) but is priced by calendar day', () => {
    const r = estimateFare([leg('rail', 12, h(26))], opts('2026-12-10')); // Fri 02:00 calendar
    expect(r.dailyCapCents).toBe(1930); // Thursday's Opal day
    expect(r.expectedCents).toBe(376); // off-peak
  });
});

describe('weekly caps (Opal week, Monday to Sunday)', () => {
  const train12 = [leg('rail', 12, h(17))]; // Tue 8 Dec, 17:00 peak, band 2: 538
  it('adult cap is $50 a week: only the room left is charged', () => {
    const r = estimateFare(train12, opts('2026-12-08', { spentThisWeekCents: 4800 }));
    expect(r.expectedCents).toBe(200);
    expect(r.weeklyCapped).toBe(true);
    expect(r.weeklyCapCents).toBe(5000);
    expect(r.notes.join(' ')).toContain('weekly maximum of $50.00');
    expect(total(train12, opts('2026-12-08', { spentThisWeekCents: 5000 }))).toBe(0);
    expect(estimateFare(train12, opts('2026-12-08', { spentThisWeekCents: 4000 })).weeklyCapped).toBe(false);
  });
  it('is not applied when nothing is known about the week', () => {
    const r = estimateFare(train12, opts('2026-12-08'));
    expect(r.expectedCents).toBe(538);
    expect(r.weeklyCapped).toBe(false);
  });
  it('the daily cap is applied first, then the weekly cap on what is left', () => {
    // daily room 130, weekly room 4000: the daily cap binds, the weekly one does not
    const a = estimateFare(train12, opts('2026-12-08', { spentTodayCents: 1800, spentThisWeekCents: 1000 }));
    expect(a.expectedCents).toBe(130);
    expect(a.weeklyCapped).toBe(false);
    // daily room 930 would allow 538, weekly room 50 does not
    const b = estimateFare(train12, opts('2026-12-08', { spentTodayCents: 1000, spentThisWeekCents: 4950 }));
    expect(b.expectedCents).toBe(50);
    expect(b.weeklyCapped).toBe(true);
    expect(b.capped).toBe(false);
  });
  it('child and concession cap is $25, Gold $17.50 (never binds before the $2.50 daily cap)', () => {
    const c = estimateFare(train12, opts('2026-12-08', { passenger: 'child', spentThisWeekCents: 2400 }));
    expect(c.weeklyCapCents).toBe(2500);
    expect(c.expectedCents).toBe(100); // child peak band 2 is 269, only 100 of the $25 is left
    expect(estimateFare(train12, opts('2026-12-08', { passenger: 'gold' })).weeklyCapCents).toBe(1750);
  });
  it('the range is capped too', () => {
    const l: FareLeg = { group: 'rail', km: { low: 9.8, expected: 10.1, high: 10.6 }, departSec: h(17), arriveSec: h(17, 20) };
    const r = estimateFare([l], opts('2026-12-08', { spentThisWeekCents: 4900 }));
    expect(r.lowCents).toBe(100);
    expect(r.highCents).toBe(100);
    expect(r.uncertain).toBe(false);
  });
});

describe('estimate ranges', () => {
  it('when the distance could fall either side of a band edge, the range shows both fares', () => {
    const l: FareLeg = { group: 'rail', km: { low: 9.8, expected: 10.1, high: 10.6 }, departSec: h(8), arriveSec: h(8, 20) };
    const r = estimateFare([l], opts('2026-12-08'));
    expect(r.lowCents).toBe(433);
    expect(r.expectedCents).toBe(538);
    expect(r.highCents).toBe(538);
    expect(r.uncertain).toBe(true);
  });
  it('a certain distance gives a single figure', () => {
    const r = estimateFare([leg('rail', 12, h(8))], opts('2026-12-08'));
    expect(r.lowCents).toBe(r.highCents);
    expect(r.uncertain).toBe(false);
  });
  it('is always labelled an estimate and names the fare table used', () => {
    const r = estimateFare([leg('rail', 12, h(8))], opts('2026-12-08'));
    expect(r.estimate).toBe(true);
    expect(r.tableId).toBe(FARE_TABLE_2025.id);
  });
});

describe('what is not included is said so', () => {
  it('airport station access fee is added on top, outside the cap, and said so', () => {
    // Workbook "Opal Fare Values 29 June 2026": standard 18.61, Green Square 12.74, Mascot 10.34, airport to airport 5.20.
    const r = estimateFare([leg('rail', 12, h(8), 20, { airport: 'standard' })], opts('2026-12-08'));
    expect(r.expectedCents).toBe(538);
    expect(r.airportFeeCents).toBe(1861);
    expect(r.notes.join(' ')).toMatch(/airport station access fee of \$18\.61/);
    expect(estimateFare([leg('rail', 6, h(8), 20, { airport: 'greenSquare' })], opts('2026-12-08')).airportFeeCents).toBe(1274);
    expect(estimateFare([leg('rail', 6, h(8), 20, { airport: 'mascot' })], opts('2026-12-08')).airportFeeCents).toBe(1034);
    expect(estimateFare([leg('rail', 2, h(8), 5, { airport: 'airportToAirport' })], opts('2026-12-08')).airportFeeCents).toBe(520);
    // Not part of the daily cap: the fare is capped, the fee is not.
    const capped = estimateFare([leg('rail', 12, h(8), 20, { airport: 'standard' })], opts('2026-12-08', { spentTodayCents: 1930 }));
    expect(capped.expectedCents).toBe(0);
    expect(capped.airportFeeCents).toBe(1861);
  });
  it('child/concession pay 16.64 at the standard airport rate; other airport rates are not published, so no fee is guessed', () => {
    const std = estimateFare([leg('rail', 12, h(8), 20, { airport: 'standard' })], opts('2026-12-08', { passenger: 'child' }));
    expect(std.airportFeeCents).toBe(1664);
    const mascot = estimateFare([leg('rail', 6, h(8), 20, { airport: 'mascot' })], opts('2026-12-08', { passenger: 'child' }));
    expect(mascot.airportFeeCents).toBe(0);
    expect(mascot.notes.join(' ')).toMatch(/not in the Opal table/);
  });
  it('a leg that cannot be priced makes the result incomplete', () => {
    const r = estimateFare([leg('rail', 12, h(8)), { group: 'unpriced', km: exact(5), departSec: h(8, 30), arriveSec: h(8, 50) }], opts('2026-12-08'));
    expect(r.complete).toBe(false);
    expect(r.expectedCents).toBe(538);
  });
  it('no transit legs, no fare', () => {
    const r = estimateFare([], opts('2026-12-08'));
    expect(r.expectedCents).toBe(0);
    expect(r.parts).toEqual([]);
  });
});
