/**
 * Meaning of the numeric `TYPE` code in TfNSW's Maritime NSW Aid to Navigation file (M11, v164).
 *
 * TfNSW publishes the codes only as a pack of icon pictures (101.emf ... 934.emf), with no names. This table was read BY EYE from those
 * icons (contact sheets in docs/aid-icons/) and follows the international buoyage pattern used in Australia (IALA region A: port red,
 * starboard green, cardinal marks black and yellow, special marks yellow). It is NOT confirmed by TfNSW. The older API that returned
 * names ("Lit Port Beacon No Top Mark") is the cross-check that 301 and 311 mean lit starboard and lit port beacons. Use it for how a
 * mark is drawn and announced, never as the only thing keeping a boat out of danger.
 */
export type AidFamily = 'beacon' | 'pile' | 'lit beacon' | 'buoy' | 'lit buoy' | 'top mark' | 'regulatory sign' | 'facility' | 'other';
export type AidRole =
  | 'starboard' | 'port' | 'north' | 'south' | 'east' | 'west' | 'isolated danger' | 'safe water' | 'special' | 'preferred channel'
  | 'mooring' | 'unknown';

export interface AidType {
  code: number;
  family: AidFamily;
  role: AidRole;
  lit: boolean;
  /** Aquaculture lease marker (icons labelled AQUA or AQ). */
  aquaculture: boolean;
  /** Regulatory speed sign: the limit in knots. */
  speedKnots?: number;
}

const SPEED_SIGNS: Record<number, number> = { 720: 4, 721: 8, 730: 6, 731: 7, 733: 10, 734: 15, 735: 5 };

/** Last two digits within a family of marks: 01 or 02 starboard, 11 to 14 port, 21 to 24 cardinals, 25 isolated danger, 26 special, 27 safe water. */
function roleFromTail(tail: number): AidRole {
  if (tail === 1 || tail === 2) return 'starboard';
  if (tail >= 11 && tail <= 14) return 'port';
  if (tail === 21) return 'north';
  if (tail === 22) return 'south';
  if (tail === 23) return 'east';
  if (tail === 24) return 'west';
  if (tail === 25) return 'isolated danger';
  if (tail === 26) return 'special';
  if (tail === 27) return 'safe water';
  return 'unknown';
}

/** Buoys come in shape groups of ten (41 to 47 spar, 51 to 57 conical, 61 to 67 pillar), each with the same order: 1 to 4 cardinals N S E W, 5 isolated, 6 special, 7 safe water. */
function buoyRole(tail: number): AidRole {
  if (tail === 1 || tail === 2) return 'starboard';
  if (tail === 11 || tail === 12) return 'port';
  if (tail >= 21 && tail <= 27) return roleFromTail(tail);
  const g = tail % 10;
  if (tail >= 41 && tail <= 67 && g >= 1 && g <= 7) return (['north', 'south', 'east', 'west', 'isolated danger', 'special', 'safe water'] as AidRole[])[g - 1]!;
  if (tail >= 70 && tail <= 76) return 'special';
  if (tail === 68 || tail === 69) return 'preferred channel';
  if (tail >= 81 && tail <= 93) return 'mooring';
  return 'unknown';
}

export function aidType(code: number): AidType {
  const hundreds = Math.floor(code / 100);
  const tail = code % 100;
  const speed = SPEED_SIGNS[code];
  const base = { code, lit: false, aquaculture: false };
  switch (hundreds) {
    case 1: return { ...base, family: 'beacon', role: roleFromTail(tail <= 14 ? tail : tail >= 21 && tail <= 27 ? tail : 0) };
    case 2: return { ...base, family: 'pile', role: roleFromTail(tail) };
    case 3: return { ...base, family: 'lit beacon', role: tail >= 15 && tail <= 17 ? 'special' : roleFromTail(tail), lit: true };
    case 4: {
      const aqua = (tail >= 31 && tail <= 37) || tail === 13 || tail === 3 || code === 473;
      return { ...base, family: 'buoy', role: tail >= 31 && tail <= 37 ? roleFromTail(20 + (tail - 30)) : buoyRole(tail), aquaculture: aqua };
    }
    case 5: {
      const aqua = (tail >= 31 && tail <= 37) || tail === 3 || tail === 13;
      return { ...base, family: 'lit buoy', role: tail >= 31 && tail <= 37 ? roleFromTail(20 + (tail - 30)) : buoyRole(tail), lit: true, aquaculture: aqua };
    }
    case 6: return { ...base, family: 'top mark', role: tail >= 3 && tail <= 10 ? 'special' : 'unknown', aquaculture: tail >= 3 && tail <= 10 };
    case 7: return { ...base, family: 'regulatory sign', role: 'unknown', ...(speed === undefined ? {} : { speedKnots: speed }) };
    case 8: return { ...base, family: 'facility', role: 'unknown' };
    default: return { ...base, family: 'other', role: 'unknown' };
  }
}
