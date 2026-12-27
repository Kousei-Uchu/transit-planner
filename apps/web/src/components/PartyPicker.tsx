import { useState } from 'react';
import { describeParty, parseParty, partyMessage, partySize, PARTY_TYPES, withPartyCount, type PartyCounts, type PassengerType } from '@transit/fares';

const NAMES: Record<PassengerType, string> = { adult: 'Adults', child: 'Children or youths', concession: 'Concessions', gold: 'Seniors or pensioners (Gold Opal)' };

interface Props { party: PartyCounts | null; onChange: (party: PartyCounts | null) => void }

/** Who is travelling (M16, web). Off, the single "Fare type" is used. On, every journey shows the total for everyone. */
export function PartyPicker({ party, onChange }: Props) {
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');
  const on = party !== null;
  const apply = (): void => {
    const parsed = parseParty(text);
    const problem = partyMessage(parsed);
    setMessage(problem ?? '');
    if (partySize(parsed.party) > 0 && parsed.unknown.length === 0) onChange(parsed.party);
  };
  return (
    <div className="party">
      <label className="field check">
        <input type="checkbox" checked={on} onChange={(e) => { setMessage(''); onChange(e.target.checked ? { adult: 2 } : null); }} />
        <span>Several people travelling</span>
      </label>
      {party && (
        <>
          <div className="when">
            {PARTY_TYPES.map((type) => (
              <label key={type} className="field"><span>{NAMES[type]}</span>
                <input type="number" min={0} max={20} inputMode="numeric" value={party[type] ?? 0}
                  onChange={(e) => { const next = withPartyCount(party, type, Number(e.target.value)); onChange(partySize(next) > 0 ? next : party); }} />
              </label>
            ))}
          </div>
          <label className="field"><span>Or type it, for example "two adults and a senior"</span>
            <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } }} />
          </label>
          <button type="button" onClick={apply} disabled={text.trim() === ''}>Use this</button>
          {message && <p className="status" role="status">{message}</p>}
          <p className="status">{describeParty(party)}. Each journey shows the total for everyone, priced from each person's own fare type. Daily and weekly caps are not applied per person. Babies and toddlers are not priced.</p>
        </>
      )}
    </div>
  );
}
