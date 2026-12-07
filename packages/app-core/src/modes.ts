import type { TransitMode } from '@transit/engine';

export const MODE_ORDER: TransitMode[] = ['tram', 'metro', 'rail', 'bus', 'ferry', 'other'];
export const MODE_STYLE: Record<TransitMode, { label: string; color: string }> = {
  rail: { label: 'Train', color: '#c2410c' },
  metro: { label: 'Metro', color: '#168388' },
  tram: { label: 'Light rail', color: '#b91c1c' },
  bus: { label: 'Bus', color: '#1d4ed8' },
  ferry: { label: 'Ferry', color: '#15803d' },
  other: { label: 'Other', color: '#4b5563' },
};
export const modeBit = (mode: TransitMode): number => 1 << MODE_ORDER.indexOf(mode);
export const modesOf = (mask: number): TransitMode[] => MODE_ORDER.filter((m) => (mask & modeBit(m)) !== 0);
/** Rail, metro, tram and ferry stops rank above bus stops in search. */
export const STATION_MASK = modeBit('rail') | modeBit('metro') | modeBit('tram') | modeBit('ferry');
