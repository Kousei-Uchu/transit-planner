import { describe, expect, it } from 'vitest';
import { laneHud, parseTurnLanes, type LanePoint } from '../src/laneGuidance';

const lanes = (v: string) => parseTurnLanes(v)!;
const roles = (p: LanePoint[], i = 0) => laneHud(p, i, 14)!.lanes.map((l) => l.role);

describe('lane guidance', () => {
  it('reads turn:lanes and refuses values it does not know', () => {
    expect(parseTurnLanes('left|through;right|')).toEqual([['left'], ['through', 'right'], ['unmarked']]);
    expect(parseTurnLanes('left|sideways')).toBeUndefined();
    expect(parseTurnLanes(undefined)).toBeUndefined();
  });

  it('says which lane serves the turn', () => {
    const hud = laneHud([{ alongM: 100, go: 'right', lanes: lanes('through|through|right') }], 0, 14)!;
    expect(hud.text).toBe('Use the right lane.');
    expect(hud.lanes.map((l) => l.role)).toEqual(['avoid', 'avoid', 'recommended']);
  });

  it('keeps out of turn lanes when going straight on', () => {
    expect(roles([{ alongM: 100, go: 'through', lanes: lanes('left|through|through;right') }])).toEqual(['avoid', 'recommended', 'ok']);
  });

  it('prepares for a turn that follows closely, and ignores a distant one', () => {
    const first: LanePoint = { alongM: 100, go: 'right', lanes: lanes('through|right|right|right') };
    const near = laneHud([first, { alongM: 300, go: 'right' }], 0, 14)!;
    expect(near.text).toBe('Stay in the right two lanes, you turn right again shortly.');
    expect(laneHud([first, { alongM: 5000, go: 'left' }], 0, 14)!.text).toBe('Use the right three lanes.');
  });

  it('words a motorway exit', () => {
    const p: LanePoint = { alongM: 100, go: 'slight_left', motorwayExit: true, lanes: lanes('slight_left|through|through') };
    expect(laneHud([p], 0, 28)!.text).toBe('Move into the far left lane and get ready to exit the motorway.');
  });

  it('avoids a closed lane', () => {
    const p: LanePoint = { alongM: 100, go: 'through', lanes: lanes('through|through|through'), blocked: [0] };
    const hud = laneHud([p], 0, 14)!;
    expect(hud.lanes.map((l) => l.role)).toEqual(['blocked', 'recommended', 'recommended']);
    expect(hud.text).toBe('Use the right two lanes.');
  });

  it('gives nothing when lane data is missing or does not fit', () => {
    expect(laneHud([{ alongM: 100, go: 'left' }], 0, 14)).toBeUndefined();
    expect(laneHud([{ alongM: 100, go: 'left', lanes: lanes('through|right') }], 0, 14)).toBeUndefined();
    expect(laneHud([{ alongM: 100, go: 'through', lanes: lanes('through|through') }], 0, 14)!.text).toBeUndefined();
  });
});
