import { expect, test } from 'vitest';
import { courseChanges, nextChange } from './courseChanges';
import { sailLegs } from './testTrack';

const summary = (track: Parameters<typeof courseChanges>[0], marks?: number[]) =>
  courseChanges(track, marks).map(({ action, headingDeg, timeUnixS }) => [
    action,
    Math.round(headingDeg),
    timeUnixS / 60,
  ]);

test('lists tacks, gybes and turns to either side, each with its heading and time', () => {
  const track = sailLegs([
    { headingDeg: 45, minutes: 120 },
    { headingDeg: -45, minutes: 120 },
    { headingDeg: -90, minutes: 120 },
    { headingDeg: 210, minutes: 120 },
    { headingDeg: 150, minutes: 120 },
    { headingDeg: 170, minutes: 120 },
  ]);
  expect(summary(track)).toEqual([
    ['Leave', 45, 0],
    ['Tack', 315, 120],
    ['Come left', 270, 240],
    ['Come left', 210, 360],
    ['Gybe', 150, 480],
    ['Come right', 170, 600],
  ]);
});

test('does not list small wobbles or a wind that swings over the stern for a minute', () => {
  const track = sailLegs([
    { headingDeg: 178, minutes: 60 },
    { headingDeg: 182, minutes: 2 },
    { headingDeg: 178, minutes: 60 },
    { headingDeg: 175, minutes: 60 },
  ]);
  expect(summary(track).map(([action]) => action)).toEqual(['Leave']);
});

test('lists the marks and the engine', () => {
  const track = sailLegs([
    { headingDeg: 90, minutes: 60 },
    { headingDeg: 60, minutes: 60 },
    { headingDeg: 60, minutes: 60, isMotoring: true },
    { headingDeg: 60, minutes: 60 },
  ]);
  expect(summary(track, [60, 210])).toEqual([
    ['Leave', 90, 0],
    ['Mark 1, come left', 60, 60],
    ['Start the engine', 60, 120],
    ['Stop the engine and sail', 60, 180],
    ['Mark 2', 60, 210],
  ]);
});

test('lists each change of sails, on its own or together with a turn or a mark', () => {
  const [full, reefed] = [{ sails: 'main and jib' }, { sails: 'second reef and jib' }];
  const track = sailLegs([
    { headingDeg: 45, minutes: 60, ...full },
    { headingDeg: 45, minutes: 60, ...reefed },
    { headingDeg: -45, minutes: 60, ...full },
    { headingDeg: -45, minutes: 60, ...reefed },
  ]);
  expect(summary(track, [180])).toEqual([
    ['Leave', 45, 0],
    ['Change to second reef and jib', 45, 60],
    ['Tack, change to main and jib', 315, 120],
    ['Mark 1, change to second reef and jib', 315, 180],
  ]);
});

test('lists no change of sails for a boat without a list, or while the engine runs', () => {
  const track = sailLegs([
    { headingDeg: 45, minutes: 60, sails: 'main and jib' },
    { headingDeg: 45, minutes: 60, sails: 'main and jib', isMotoring: true },
    { headingDeg: 45, minutes: 60, sails: 'second reef and jib' },
    { headingDeg: 45, minutes: 60, sails: null },
  ]);
  expect(summary(track).map(([action]) => action)).toEqual([
    'Leave',
    'Start the engine',
    'Stop the engine and sail, change to second reef and jib',
  ]);
});

test('uses the name of a mark that has one', () => {
  const track = sailLegs([
    { headingDeg: 90, minutes: 60 },
    { headingDeg: -90, minutes: 60 },
  ]);
  expect(courseChanges(track, [60], ['Turn back']).map(({ action }) => action)).toEqual([
    'Leave',
    'Turn back, gybe',
  ]);
});

test('finds the next change after a time', () => {
  const changes = courseChanges(
    sailLegs([
      { headingDeg: 45, minutes: 60 },
      { headingDeg: -45, minutes: 60 },
    ]),
  );
  expect(nextChange(changes, 0)?.action).toBe('Tack');
  expect(nextChange(changes, 3600)).toBeUndefined();
});

test('follows a slow bend with a few headings', () => {
  const track = sailLegs(
    Array.from({ length: 60 }, (_, i) => ({ headingDeg: 60 + i, minutes: 5 })),
  );
  const headings = courseChanges(track).map(({ headingDeg }) => headingDeg);
  expect(headings.length).toBeGreaterThan(2);
  expect(headings.length).toBeLessThan(10);
  expect(headings).toEqual(headings.toSorted((a, b) => a - b));
});
