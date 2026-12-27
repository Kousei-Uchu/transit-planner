import { describe, expect, it } from 'vitest';
import { cleanParty, describeParty, parseParty, partySize } from '../src';

describe('parseParty', () => {
  it('reads the example from the request', () => {
    const r = parseParty('two adults, one senior, and one youth are coming');
    expect(r.party).toEqual({ adult: 2, gold: 1, child: 1 });
    expect(r.unknown).toEqual([]);
  });
  it('reads digits, plus signs and a bare noun as one', () => {
    expect(parseParty('2 adults + 3 kids').party).toEqual({ adult: 2, child: 3 });
    expect(parseParty('an adult and a pensioner').party).toEqual({ adult: 1, gold: 1 });
    expect(parseParty('adult').party).toEqual({ adult: 1 });
  });
  it('treats me as one adult', () => {
    expect(parseParty('me and two kids').party).toEqual({ adult: 1, child: 2 });
  });
  it('adds repeated kinds together', () => {
    expect(parseParty('one adult, two children, one adult').party).toEqual({ adult: 2, child: 2 });
  });
  it('sorts students as concession', () => {
    expect(parseParty('three students').party).toEqual({ concession: 3 });
  });
  it('lists babies as not counted rather than pricing them', () => {
    const r = parseParty('two adults and a baby');
    expect(r.party).toEqual({ adult: 2 });
    expect(r.notCounted).toEqual(['baby']);
  });
  it('reports words it does not understand instead of guessing', () => {
    const r = parseParty('two adults and a dragon');
    expect(r.unknown).toEqual(['dragon']);
  });
  it('reports a number with nothing after it', () => {
    expect(parseParty('two adults and three').unknown).toEqual(['3']);
  });
  it('rejects a party over the limit', () => {
    expect(parseParty('15 adults and 10 kids').unknown).toEqual(['more than 20 people']);
  });
});

describe('cleanParty and describeParty', () => {
  it('accepts whole counts of the four types', () => {
    expect(cleanParty({ adult: 2, gold: 1 })).toEqual({ adult: 2, gold: 1 });
    expect(partySize({ adult: 2, gold: 1 })).toBe(3);
  });
  it('rejects fractions, negatives, strings, unknown types alone and nobody', () => {
    expect(cleanParty({ adult: 1.5 })).toBeNull();
    expect(cleanParty({ adult: -1 })).toBeNull();
    expect(cleanParty({ adult: '2' })).toBeNull();
    expect(cleanParty({ dog: 2 })).toBeNull();
    expect(cleanParty({})).toBeNull();
    expect(cleanParty({ adult: 21 })).toBeNull();
    expect(cleanParty(null)).toBeNull();
  });
  it('describes a party in words', () => {
    expect(describeParty({ adult: 2, child: 1, gold: 1 })).toBe('2 adults, 1 child or youth, 1 senior or pensioner');
  });
});
