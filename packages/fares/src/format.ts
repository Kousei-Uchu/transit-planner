import type { FareEstimate } from './fares';

export const formatCents = (cents: number): string => `$${(cents / 100).toFixed(2)}`;

/** "$5.38" or "$4.33 to $5.38" when the distance puts the fare in two prices. Always prefixed "about" by callers if needed. */
export function formatFare(f: FareEstimate): string {
  return f.uncertain ? `${formatCents(f.lowCents)} to ${formatCents(f.highCents)}` : formatCents(f.expectedCents);
}
