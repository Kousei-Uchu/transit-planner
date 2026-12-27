import { describe, expect, it } from 'vitest';
import { parseParty, partyMessage, partySize, withPartyCount } from '../src/party';

describe('partyMessage', () => {
  it('is silent when everything was understood', () => {
    expect(partyMessage(parseParty('two adults and a senior'))).toBeUndefined();
  });
  it('names words it did not understand and says nothing was changed', () => {
    expect(partyMessage(parseParty('two adults and a dragon'))).toMatch(/Not understood: dragon.*Nothing was changed/);
  });
  it('says babies are not priced, with or without others', () => {
    expect(partyMessage(parseParty('two adults and a baby'))).toMatch(/Not priced: baby.*other 2/);
    expect(partyMessage(parseParty('a baby'))).toMatch(/Only baby/);
    expect(partyMessage(parseParty(''))).toMatch(/Nobody found/);
  });
});

describe('withPartyCount', () => {
  it('sets, removes and clamps a count', () => {
    expect(withPartyCount({ adult: 2 }, 'child', 3)).toEqual({ adult: 2, child: 3 });
    expect(withPartyCount({ adult: 2, child: 3 }, 'child', 0)).toEqual({ adult: 2 });
    expect(withPartyCount({ adult: 2 }, 'adult', -4)).toEqual({});
    expect(withPartyCount({ adult: 2 }, 'adult', Number.NaN)).toEqual({});
    expect(withPartyCount({ adult: 15 }, 'child', 99)).toEqual({ adult: 15, child: 5 });
    expect(partySize(withPartyCount({ adult: 20 }, 'gold', 5))).toBe(20);
  });
});
