import type { TransitMode } from '@transit/engine';
import { MODE_STYLE } from './modes';

/**
 * Line colours from the "Transport Network Colour Chart" (supplied by the owner, 7 December 2026). Where the chart has no entry (buses,
 * unmatched routes) the mode colour in MODE_STYLE is used. Hex values are as printed in the chart. One chart inconsistency: L4's RGB
 * (206/12/78) is #CE0C4E but its printed hex is #BB2043; the hex is used.
 */
const T = { T1: '#F99D1C', T2: '#0098CD', T3: '#F37021', T4: '#005AA3', T5: '#C4258F', T6: '#7C3E21', T7: '#6F818E', T8: '#00954C', T9: '#D11F2F' };
const F = { F1: '#00774B', F2: '#144734', F3: '#648C3C', F4: '#BFD730', F5: '#286142', F6: '#00AB51', F7: '#00B189', F8: '#55622B', F9: '#65B32E', F10: '#5AB031', STKN: '#5AB031' };
const L = { L1: '#BE1622', L2: '#DD1E25', L3: '#781140', L4: '#BB2043', NLR: '#EE343F' };

export const LINE_COLORS: Record<string, string> = { M1: '#168388', ...T, ...F, ...L };

export const INTERCITY_COLORS = {
  'Blue Mountains': '#F99D1C',
  'Central Coast & Newcastle': '#D11F2F',
  Hunter: '#833134',
  'South Coast': '#005AA3',
  'Southern Highlands': '#00954C',
} as const;
export const REGIONAL_TRAINS = '#F6891F';
export const REGIONAL_COACHES = '#732A82';

/** Intercity lines, matched on the GTFS short code or on words in the long name. */
const INTERCITY: { color: string; codes: string[]; words: RegExp }[] = [
  { color: INTERCITY_COLORS['Blue Mountains'], codes: ['BMT'], words: /blue mountains|\bpenrith\b.*\bkatoomba\b|lithgow/i },
  { color: INTERCITY_COLORS['Central Coast & Newcastle'], codes: ['CCN'], words: /central coast|newcastle.*central|gosford/i },
  { color: INTERCITY_COLORS.Hunter, codes: ['HUN'], words: /hunter|scone|dungog/i },
  { color: INTERCITY_COLORS['South Coast'], codes: ['SCO'], words: /south coast|kiama|bomaderry|port kembla/i },
  { color: INTERCITY_COLORS['Southern Highlands'], codes: ['SHL'], words: /southern highlands|moss vale|goulburn/i },
];

export interface RouteLike { mode: TransitMode; shortName?: string; longName?: string; id?: string }

/** The line colour for a route, or the mode colour when the chart has none. */
export function routeColor(route: RouteLike): string {
  const short = (route.shortName ?? '').trim().toUpperCase();
  const feed = (route.id ?? '').split(':')[0];
  if (route.mode === 'metro') return LINE_COLORS.M1!;
  if (route.mode === 'rail' || route.mode === 'tram' || route.mode === 'ferry') {
    const direct = LINE_COLORS[short];
    if (direct && (route.mode !== 'rail' || /^T\d$/.test(short)) && (route.mode !== 'tram' || /^(L\d|NLR)$/.test(short)) && (route.mode !== 'ferry' || /^(F\d+|STKN)$/.test(short))) return direct;
  }
  if (route.mode === 'rail') {
    const name = `${route.longName ?? ''}`;
    const hit = INTERCITY.find((l) => l.codes.includes(short) || l.words.test(name));
    if (hit) return hit.color;
    if (feed === 'nswtrains') return REGIONAL_TRAINS;
  }
  if (route.mode === 'bus' && feed === 'nswtrains') return REGIONAL_COACHES;
  return MODE_STYLE[route.mode].color;
}

/** Black or white text, whichever reads better on the background (WCAG contrast). */
export function textOn(background: string): string {
  const lum = (hex: string): number => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const l = lum(background);
  const whiteContrast = 1.05 / (l + 0.05);
  const darkContrast = (l + 0.05) / (lum('#111827') + 0.05);
  return whiteContrast >= darkContrast ? '#ffffff' : '#111827';
}

/** Background and text colours for a route's chip. */
export function routeChip(route: RouteLike): { background: string; color: string } {
  const background = routeColor(route);
  return { background, color: textOn(background) };
}
