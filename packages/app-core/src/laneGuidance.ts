/**
 * Lane awareness and the lane HUD model (M10b; docs/road-navigation.md section 3). Pure logic: there is no road
 * graph or live closure source yet, so nothing feeds this from a real road. Lanes are listed left to right in the
 * direction of travel, as in OSM. Missing or unclear data gives no advice rather than a guess.
 */
import type { DriveDirection } from './drivingGuidance';

export type LaneArrow = DriveDirection | 'through' | 'u_turn' | 'merge_left' | 'merge_right' | 'unmarked';
export type LaneGo = DriveDirection | 'through' | 'u_turn';

/** A point on the route where lanes matter, including ones driven straight through. */
export interface LanePoint {
  alongM: number;
  go: LaneGo;
  lanes?: readonly (readonly LaneArrow[])[];
  /** Lane indexes (0 is the left lane) a live source says are closed. */
  blocked?: readonly number[];
  motorwayExit?: boolean;
}

export type LaneRole = 'recommended' | 'ok' | 'avoid' | 'blocked';
export interface LaneHud {
  lanes: { arrows: readonly LaneArrow[]; role: LaneRole }[];
  /** Undefined when there is nothing worth saying (any lane will do, or no open lane serves). */
  text?: string;
}

/** A later turn this close (seconds at the current speed, and never under the metres) decides the lane now. Proposed. */
export const FORESIGHT_SEC = 30;
export const FORESIGHT_MIN_M = 300;

const OSM: Record<string, LaneArrow> = {
  left: 'left', right: 'right', through: 'through', reverse: 'u_turn', none: 'unmarked', '': 'unmarked',
  slight_left: 'slight_left', slight_right: 'slight_right', sharp_left: 'sharp_left', sharp_right: 'sharp_right',
  merge_to_left: 'merge_left', merge_to_right: 'merge_right',
};

/** OSM `turn:lanes`, e.g. "left|through|through;right". Undefined if any value is not understood. */
export function parseTurnLanes(value: string | undefined): LaneArrow[][] | undefined {
  if (!value) return undefined;
  const lanes = value.split('|').map((lane) => lane.split(';').map((v) => OSM[v.trim()]));
  return lanes.every((l) => l.every((a) => a !== undefined)) ? (lanes as LaneArrow[][]) : undefined;
}

const sideOf = (go: LaneGo): 'left' | 'right' | undefined =>
  go === 'u_turn' || go.endsWith('right') ? 'right' : go.endsWith('left') ? 'left' : undefined;

function serves(arrows: readonly LaneArrow[], go: LaneGo): boolean {
  if (go === 'through') return arrows.includes('through') || arrows.includes('unmarked');
  if (go === 'u_turn') return arrows.includes('u_turn');
  const side = sideOf(go);
  return arrows.some((a) => a !== 'u_turn' && !a.startsWith('merge') && a !== 'through' && a !== 'unmarked' && sideOf(a as LaneGo) === side);
}

const NUMBER = ['', '', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const NTH = ['', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];

/** "the left lane", "the right two lanes", "the second lane from the left". */
function laneName(picked: readonly number[], total: number): string | undefined {
  const first = picked[0]!;
  const last = picked[picked.length - 1]!;
  if (last - first + 1 !== picked.length) return undefined; // not side by side: the HUD shows it
  const n = picked.length;
  if (first === 0) return n === 1 ? 'the left lane' : `the left ${NUMBER[n]} lanes`;
  if (last === total - 1) return n === 1 ? 'the right lane' : `the right ${NUMBER[n]} lanes`;
  if (total === 3 && n === 1) return 'the middle lane';
  return n === 1 ? `the ${NTH[first]} lane from the left` : `the middle ${NUMBER[n]} lanes`;
}

/**
 * The HUD and words for the decision point `points[index]`. The foresight rule: if a turn follows closely, keep to
 * the lanes on its side among those that serve this point; going straight on, keep out of turn lanes otherwise.
 */
export function laneHud(points: readonly LanePoint[], index: number, speedMps: number): LaneHud | undefined {
  const point = points[index];
  if (!point?.lanes || point.lanes.length === 0) return undefined;
  const lanes = point.lanes;
  const blocked = new Set(point.blocked ?? []);
  const open = lanes.map((_, i) => i).filter((i) => !blocked.has(i) && serves(lanes[i]!, point.go));
  if (open.length === 0 && !lanes.some((l) => serves(l, point.go))) return undefined; // data does not fit the route

  const later = points.slice(index + 1).find((p) => p.go !== 'through');
  const near = later && later.alongM - point.alongM <= Math.max(FORESIGHT_MIN_M, speedMps * FORESIGHT_SEC) ? later : undefined;
  const side = near ? sideOf(near.go) : undefined;

  let picked = open;
  if (point.go === 'through') {
    const straightOnly = open.filter((i) => lanes[i]!.every((a) => a === 'through' || a === 'unmarked'));
    // A shared lane on the side of the coming turn is the right place to be; otherwise prefer straight-only lanes.
    if (!side && straightOnly.length > 0) picked = straightOnly;
  }
  if (side && picked.length > 1) {
    const keep = picked.length >= 3 ? 2 : 1;
    picked = side === 'left' ? picked.slice(0, keep) : picked.slice(-keep);
  }

  const hud: LaneHud = {
    lanes: lanes.map((arrows, i) => ({
      arrows,
      role: blocked.has(i) ? 'blocked' : picked.includes(i) ? 'recommended' : open.includes(i) ? 'ok' : 'avoid',
    })),
  };
  const name = picked.length > 0 && picked.length < lanes.length ? laneName(picked, lanes.length) : undefined;
  if (!name) return hud;
  if (point.motorwayExit) {
    const far = name === 'the left lane' ? 'the far left lane' : name === 'the right lane' ? 'the far right lane' : name;
    hud.text = `Move into ${far} and get ready to exit the motorway.`;
  } else if (side) {
    const again = sideOf(point.go) === side ? ' again' : '';
    hud.text = `Stay in ${name}, you turn ${side}${again} shortly.`;
  } else {
    hud.text = `Use ${name}.`;
  }
  return hud;
}
