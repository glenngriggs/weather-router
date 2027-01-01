import { expect, test } from 'vitest';
import { boatOf } from './boats';
import {
  describeMark,
  emptyField,
  emptyMark,
  firstTimes,
  timesInZone,
  toPlan,
  withStorms,
  type Form,
} from './form';
import { fieldOf } from './session.svelte';
import { FIRST_SETTINGS } from './settings';

const utcS = (text: string) => Date.parse(text) / 1000;
const field = (label: string, latDeg: number, lonDeg: number, zone = 'America/Chicago') =>
  fieldOf({ label, latDeg, lonDeg, zone });
const CHICAGO = field('Chicago', 41.9, -87.5);
const MACKINAC = field('Mackinac Island', 45.8, -84.6, 'America/Detroit');
const F27 = boatOf('f-27');

const form = (more: Partial<Form> = {}): Form => ({
  from: CHICAGO,
  to: MACKINAC,
  boatId: 'f-27',
  mode: 'race',
  leave: { day: '2026-07-11', clock: '06:00' },
  last: { day: '2026-07-12', clock: '06:00' },
  everyHours: 3,
  backBy: '18:00',
  marks: [],
  areas: [],
  ...more,
});
const NOW = utcS('2026-07-11T10:30Z');
const plan = (more: Partial<Form> = {}, settings = FIRST_SETTINGS, nowUnixS = NOW) =>
  toPlan(form(more), settings, F27, '{}', nowUnixS);

test('takes the times in the zone of the start, or in UTC', () => {
  expect(plan().question.departureUnixS).toBe(utcS('2026-07-11T11:00Z'));
  const inUtc = plan({}, { ...FIRST_SETTINGS, usesUtc: true });
  expect(inUtc.question.departureUnixS).toBe(utcS('2026-07-11T06:00Z'));
});

test('a change of zone keeps the moments and changes the clock', () => {
  const evening = form({ leave: { day: '2026-07-11', clock: '21:00' }, backBy: '23:30' });
  expect(timesInZone(evening, 'America/Chicago', 'UTC')).toEqual({
    leave: { day: '2026-07-12', clock: '02:00' },
    last: { day: '2026-07-12', clock: '11:00' },
    backBy: '04:30',
  });
});

test('a race has marks and areas and no limits', () => {
  const { question, daySail } = plan({
    marks: [
      { ...emptyMark(1), ...field('Buoy', 45, -85) },
      { ...emptyMark(2), ...field('Gap', 45.5, -85), side: 'any' },
    ],
    areas: [{ id: 3, text: '42 0 N 87 0 W; 42 10 N 87 0 W;42 10 N 87 10 W; ' }],
  });
  expect(question.course).toEqual({
    start: { latDeg: 41.9, lonDeg: -87.5 },
    marks: [
      { latDeg: 45, lonDeg: -85, side: 'port' },
      { latDeg: 45.5, lonDeg: -85, side: null },
    ],
    finish: { latDeg: 45.8, lonDeg: -84.6 },
  });
  expect(question.closedAreas).toHaveLength(1);
  expect(question.closedAreas[0]?.[2]?.latDeg).toBeCloseTo(42.1667);
  expect(question.limits.windKn).toBeNull();
  expect([question.window, daySail]).toEqual([null, null]);
});

test('a passage has the limits of the sailor and neither marks nor drawn areas', () => {
  const own = {
    limits: { waveHeightM: 1.8 },
    avoidsNightArrival: true,
    motoring: { belowKn: 3, speedKn: 5 },
  };
  const settings = { ...FIRST_SETTINGS, ownLimits: { 'f-27': own } };
  const more = {
    marks: [{ ...emptyMark(1), ...field('Buoy', 45, -85) }],
    areas: [{ id: 1, text: 'nonsense' }],
  };
  const { question } = plan({ mode: 'passage', ...more }, settings);
  expect(question.course.marks).toEqual([]);
  expect(question.closedAreas).toEqual([]);
  expect(question.limits).toMatchObject({ windKn: 25, waveHeightM: 1.8 });
  expect(question).toMatchObject({ avoidsNightArrival: true, motoring: own.motoring });
  const race = plan({}, settings).question;
  expect(race).toMatchObject({ avoidsNightArrival: false, motoring: null });
});

test('Departure has a window', () => {
  expect(plan({ mode: 'departure' }).question.window).toEqual({
    firstUnixS: utcS('2026-07-11T11:00Z'),
    lastUnixS: utcS('2026-07-12T11:00Z'),
    everyHours: 3,
  });
});

test('a day sail ends where it starts, with or without a place to go to', () => {
  const { question, daySail } = plan({ mode: 'daySail', to: emptyField() });
  expect(question.course.finish).toEqual(question.course.start);
  expect(daySail).toEqual({ backByUnixS: utcS('2026-07-11T23:00Z'), place: null });
  expect(plan({ mode: 'daySail' }).daySail?.place).toEqual({ latDeg: 45.8, lonDeg: -84.6 });
  expect(plan({ mode: 'daySail', backBy: '02:00' }).daySail?.backByUnixS).toBe(
    utcS('2026-07-12T07:00Z'),
  );
});

test('an island is a mark to go around and not one to go through', () => {
  const island = { ...emptyMark(1), ...field('Block Island', 41.17, -71.58), isOnLand: true };
  expect(plan({ marks: [island] }).question.course.marks).toEqual([
    { latDeg: 41.17, lonDeg: -71.58, side: 'port' },
  ]);
  expect(describeMark(island, 1)).toBe(
    'Mark 1 is on land. If that is an island, the boat passes it and leaves it to port.',
  );
  const through = { ...island, side: 'any' as const };
  expect(() => plan({ marks: [through] })).toThrow('cannot go through it. Choose a side');
  expect(describeMark({ ...island, leastDepth: '6ft' }, 1)).toBe(
    'Mark 1 is on land or in water that is less than 6 ft deep. If that is an island or a shoal, the boat passes it and leaves it to port.',
  );
});

test('says that a name on the water is only a point, and nothing about a buoy', () => {
  const catalina = { ...emptyMark(2), ...field('Catalina Island', 33.346, -118.325) };
  expect(describeMark(catalina, 2)).toContain('Mark 2 is on the water');
  expect(describeMark({ ...catalina, side: 'any' }, 2)).toBe('');
  expect(describeMark({ ...emptyMark(1), ...field('41 0.0 N 71 0.0 W', 41, -71) }, 1)).toBe('');
  expect(describeMark(emptyMark(1), 1)).toBe('');
});

test('says what is missing', () => {
  expect(() => plan({ from: emptyField() })).toThrow('There is no start. Type a name');
  expect(() => plan({ to: emptyField() })).toThrow('There is no finish.');
  expect(() => plan({ marks: [emptyMark(1)] })).toThrow('Mark 1 has');
  expect(() => plan({ areas: [{ id: 1, text: '42 0 N 87 0 W' }] })).toThrow('Area 1 needs');
  expect(() => plan({ leave: { day: '2026-07-11', clock: '6h' } })).toThrow('is not a time');
});

test('tells of a time that the clocks skip', () => {
  const { notices } = plan({ leave: { day: '2026-03-08', clock: '02:30' } }, FIRST_SETTINGS, 0);
  expect(notices).toEqual([expect.stringContaining('Clocks go forward')]);
});

test('says so if the start is long ago, but not for the last hour', () => {
  expect(plan({}, FIRST_SETTINGS, utcS('2026-07-11T11:50Z')).notices).toEqual([]);
  expect(plan({}, FIRST_SETTINGS, utcS('2026-07-11T16:10Z')).notices).toEqual([
    'The time to leave was 5h10 ago. The route starts then and not now.',
  ]);
});

const square = (southDeg: number, westDeg: number) => [
  { latDeg: southDeg, lonDeg: westDeg },
  { latDeg: southDeg + 1, lonDeg: westDeg },
  { latDeg: southDeg + 1, lonDeg: westDeg + 1 },
  { latDeg: southDeg, lonDeg: westDeg + 1 },
];
const milton = (closed: ReturnType<typeof square>) => ({
  storms: [{ name: 'Hurricane Milton', closedAreas: [closed] }],
  notices: ['Storm notice.'],
});

test('closes the areas of the storms of now, next to those that were drawn', () => {
  const drawn = plan({ areas: [{ id: 3, text: '42 0 N 87 0 W; 42 10 N 87 0 W;42 10 N 87 10 W' }] });
  const [old, now] = [square(43, -87), square(44, -86)];
  const first = withStorms(drawn, milton(old));
  expect(first.question.closedAreas).toEqual([...drawn.drawnAreas, old]);
  const second = withStorms(first, milton(now));
  expect(second.question.closedAreas).toEqual([...drawn.drawnAreas, now]);
  expect(second.stormNotices).toEqual(['Storm notice.']);
});

test('names the storm if the start, the finish or a mark is in its area', () => {
  const inside = (closed: ReturnType<typeof square>, more: Partial<Form> = {}) =>
    withStorms(plan(more), milton(closed));
  const why = 'is in the area where the center or the gales of Hurricane Milton may go';
  expect(() => inside(square(41, -88))).toThrow(`The start ${why}. The router looks for no route`);
  expect(() => inside(square(45, -85))).toThrow(`The finish ${why}`);
  const marks = [{ ...emptyMark(1), ...field('Buoy', 43.5, -86.5), side: 'any' as const }];
  expect(() => inside(square(43, -87), { marks })).toThrow(`Mark 1 ${why}`);
  expect(() => inside(square(41, -88), { mode: 'daySail' })).toThrow(`The start ${why}`);
});

test('offers the next full hour', () => {
  expect(firstTimes(utcS('2026-12-31T23:10Z'), 'America/Chicago')).toEqual({
    leave: { day: '2026-12-31', clock: '18:00' },
    last: { day: '2027-01-01', clock: '18:00' },
  });
});
