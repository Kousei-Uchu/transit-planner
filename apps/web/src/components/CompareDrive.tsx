import { useState } from 'react';
import { compareOpalToCar, comparisonHeadline } from '@transit/app-core';

/** Opal against driving (v199), matching the iPhone. The web app has no driving routes, so the distance is typed. */
export function CompareDrive({ opalCents }: { opalCents: number }) {
  const [v, setV] = useState({ km: '', use: '', price: '', tolls: '', parking: '' });
  const field = (label: string, key: keyof typeof v) => (
    <label className="field"><span>{label}</span><input type="number" min="0" step="0.1" inputMode="decimal" value={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.value })} /></label>
  );
  const n = (s: string): number | undefined => (s !== '' && Number(s) >= 0 ? Number(s) : undefined);
  const km = n(v.km), use = n(v.use), price = n(v.price), tolls = n(v.tolls), parking = n(v.parking);
  const result = km !== undefined && use !== undefined && price !== undefined
    ? compareOpalToCar(opalCents, { km, ...(tolls !== undefined ? { tollsCents: Math.round(tolls * 100) } : {}), ...(parking !== undefined ? { parkingCents: Math.round(parking * 100) } : {}) }, { litresPer100km: use, fuelCentsPerLitre: price })
    : null;
  return (
    <details>
      <summary>Compare with driving</summary>
      {field('Driving distance (km)', 'km')}
      {field('Fuel use (L per 100 km)', 'use')}
      {field('Fuel price (cents per litre)', 'price')}
      {field('Tolls ($, optional)', 'tolls')}
      {field('Parking ($, optional)', 'parking')}
      {result && (
        <div aria-live="polite">
          <p><strong>{comparisonHeadline(result)}</strong></p>
          {result.assumptions.map((a) => <p key={a} className="status">{a}</p>)}
          <p className="status">One way. The Opal fare is an estimate.</p>
        </div>
      )}
    </details>
  );
}
