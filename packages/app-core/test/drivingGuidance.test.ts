import { describe, expect, it } from 'vitest';
import { driveInstruction, driveStayText, nextDriveAnnouncement, type DriveManoeuvre, type DriveSaid } from '../src/drivingGuidance';

const turn = (over: Partial<DriveManoeuvre> = {}): DriveManoeuvre => ({ kind: 'turn', direction: 'left', alongM: 1000, limitKmh: 60, ...over });
const at = (alongM: number, speedMps = 16) => ({ alongM, speedMps });

describe('driving instruction wording (M10a)', () => {
  it('says "next lights" only when no other lights come first', () => {
    const m = turn({ signals: true, earlierSignalsM: [] });
    expect(driveInstruction(m, 'early', at(0))).toBe('Turn left at the next lights.');
    expect(driveInstruction({ ...m, earlierSignalsM: [500] }, 'early', at(0))).toBe('Turn left at the second set of lights.');
    expect(driveInstruction({ ...m, earlierSignalsM: [300, 500] }, 'early', at(0))).toBe('In about a minute, turn left.');
    // Lights already passed no longer count.
    expect(driveInstruction({ ...m, earlierSignalsM: [300, 500] }, 'prepare', at(600))).toBe('Get ready to turn left at the next lights.');
    // Not knowing about other lights is not the same as there being none.
    expect(driveInstruction(turn({ signals: true }), 'prepare', at(700))).toBe('Get ready to turn left very shortly.');
  });

  it('counts streets on slow roads and exits on motorways', () => {
    expect(driveInstruction(turn({ limitKmh: 50, earlierStreetsM: [900] }), 'prepare', at(700))).toBe('Get ready to take the second street on the left.');
    expect(driveInstruction(turn({ limitKmh: 80, earlierStreetsM: [] }), 'prepare', at(700))).toBe('Get ready to turn left very shortly.');
    const exit = turn({ kind: 'exit', motorway: true, limitKmh: 110, earlierExitsM: [600], destination: 'Penrith' });
    expect(driveInstruction(exit, 'early', at(0, 30))).toBe('Take the exit after next, towards Penrith.');
    expect(driveInstruction(exit, 'prepare', at(700, 30))).toBe('Get ready to take the next exit, towards Penrith.');
    expect(driveInstruction(turn({ kind: 'roundabout', roundaboutExit: 2 }), 'now', at(990))).toBe('Take the second exit at the roundabout now.');
  });

  it('names a street only on a slow road, and only at the turn', () => {
    expect(driveInstruction(turn({ limitKmh: 50, street: 'King Street' }), 'now', at(990))).toBe('Turn left into King Street now.');
    expect(driveInstruction(turn({ limitKmh: 80, street: 'King Street' }), 'now', at(990))).toBe('Turn left now.');
    expect(driveInstruction(turn({ limitKmh: 50, street: 'King Street' }), 'prepare', at(800))).not.toContain('King');
  });

  it('joins two manoeuvres only when the second follows within 15 seconds', () => {
    const second = turn({ direction: 'right', alongM: 1150 });
    expect(driveInstruction(turn(), 'now', { ...at(990), next: second })).toBe('Turn left now, then turn right.');
    expect(driveInstruction(turn(), 'now', { ...at(990), next: { ...second, alongM: 1600 } })).toBe('Turn left now.');
  });

  it('warns further back at speed, and still ahead of the junction when crawling', () => {
    const m = [turn({ alongM: 2000, limitKmh: 100 })];
    expect(nextDriveAnnouncement(m, at(400, 28))?.stage).toBe('early'); // 1600 m is under 60 s at 28 m/s
    expect(nextDriveAnnouncement(m, at(400, 14))).toBeUndefined();
    expect(nextDriveAnnouncement([turn({ limitKmh: 10 })], at(985, 0))?.stage).toBe('now');
  });

  it('says each stage once, skips stages it was too late for, and does not re-warn a chained turn', () => {
    const route = [turn(), turn({ direction: 'right', alongM: 1150 }), turn({ kind: 'arrive', alongM: 3000 })];
    let said: DriveSaid = {};
    const heard: string[] = [];
    for (let along = 0; along <= 3000; along += 8) {
      const a = nextDriveAnnouncement(route, at(along), said);
      if (a) { said = a.said; heard.push(`${a.index}:${a.stage}`); }
    }
    expect(heard).toEqual(['0:early', '0:prepare', '0:now', '1:now', '2:early', '2:prepare', '2:now']);
    expect(nextDriveAnnouncement(route, at(800))?.stage).toBe('prepare'); // joined late: the early warning is not said
    expect(nextDriveAnnouncement(route, at(3001))).toBeUndefined();
  });

  it('uses distance only for a long stretch', () => {
    const exit = turn({ kind: 'exit', motorway: true, limitKmh: 110, alongM: 25_000 });
    expect(driveStayText(exit, at(0, 30))).toBe('Stay on the motorway for 25 kilometres.');
    expect(driveStayText(exit, at(23_500, 30))).toBeUndefined();
  });
});
