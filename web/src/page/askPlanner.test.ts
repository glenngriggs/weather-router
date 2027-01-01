import { afterEach, expect, test, vi } from 'vitest';
import type { Departure, Planner } from '../planning/plan';
import { checked } from '../warnings/checked';
import { loadStorms, type Storm } from '../warnings/storms';
import { closestToLimits, findAnswer, loadStormAreas } from './askPlanner';
import type { Plan } from './form';

vi.mock('../warnings/storms');
afterEach(() => vi.useRealTimers());

const START = { latDeg: 0, lonDeg: 0 };
const QUESTION = { departureUnixS: 100 } as Plan['question'];
const plan = (more: Partial<Plan> = {}): Plan => ({
  question: QUESTION,
  drawnAreas: [],
  daySail: null,
  notices: [],
  stormNotices: [],
  ...more,
});
const sailed = (departureUnixS: number, hours: number, broken = 0, wrongSideMarks: number[] = []) =>
  ({
    departureUnixS,
    finishUnixS: departureUnixS + hours * 3600,
    brokenLimits: Array(broken).fill({}),
    uncheckedLimits: [],
    touches: [],
    wrongSideMarks,
    withoutSails: null,
    problem: null,
  }) as unknown as Departure;

test('Departure draws the route of the best time to leave', async () => {
  const table = { best: sailed(700, 5), departures: [] };
  const findRoute = vi.fn().mockResolvedValue('route');
  const onFirst = vi.fn();
  const planner = { findRoute, compareDepartures: () => Promise.resolve(table) };
  const window = { firstUnixS: 100, lastUnixS: 900, everyHours: 1 as const };
  const found = await findAnswer(
    planner as unknown as Planner,
    plan({ question: { ...QUESTION, window } }),
    {},
    onFirst,
  );
  const [asked, , show] = findRoute.mock.lastCall as Parameters<Planner['findRoute']>;
  expect(asked).toEqual({ departureUnixS: 700, window });
  show?.('quick' as never);
  expect(onFirst).toHaveBeenCalledWith({ ...found, route: 'quick' });
  expect(found).toEqual({ route: 'route', departures: table, area: null, spareS: null });

  const question = { ...QUESTION, window };
  await findAnswer(planner as unknown as Planner, plan({ question }), {}, onFirst, 300);
  expect(findRoute.mock.lastCall?.[0]).toMatchObject({ departureUnixS: 300 });
});

test('takes the closest departure if none keeps the limits', () => {
  const problem = { departureUnixS: 0, problem: 'No forecast.' };
  const departures = [problem, sailed(1, 5, 2), sailed(2, 9, 1), sailed(3, 8, 1)];
  expect(closestToLimits(departures)).toBe(departures[3]);
  const unsafe = sailed(5, 1, 0, [0]);
  expect(closestToLimits([unsafe, ...departures])).toBe(departures[3]);
  expect(() => closestToLimits([problem, problem])).toThrow(
    'No departure in this window works. No forecast.',
  );
});

test('a day sail draws an area, or a route if there is a place to go to', async () => {
  const planner = {
    findDaySailArea: () => Promise.resolve('area'),
    sailOutAndBack: () => Promise.resolve({ route: 'route', spareS: 60 }),
  } as unknown as Planner;
  const ask = (place: typeof START | null) =>
    findAnswer(planner, plan({ daySail: { backByUnixS: 900, place } }), {}, vi.fn());
  expect(await ask(null)).toMatchObject({ route: null, area: 'area' });
  expect(await ask(START)).toMatchObject({ route: 'route', area: null, spareS: 60 });
});

test('finds all storms, also if the map does not have all of them', async () => {
  const storms = [{ closedAreas: [[START]] }, { closedAreas: [] }] as unknown as Storm[];
  vi.mocked(loadStorms).mockResolvedValueOnce(checked(storms, []));
  expect(await loadStormAreas(START, 0)).toEqual({ storms, notices: [] });
  vi.mocked(loadStorms).mockResolvedValueOnce(checked(storms, [{ reason: 'One has no cone.' }]));
  expect(await loadStormAreas(START, 0)).toEqual({ storms, notices: [] });
});

test('says so if the storms are not known, and does not wait for ever', async () => {
  vi.mocked(loadStorms).mockRejectedValueOnce(new Error('No connection.'));
  const { storms, notices } = await loadStormAreas(START, 0);
  expect(storms).toEqual([]);
  expect(notices[0]).toMatch(/may go through one\. No connection\.$/);

  vi.useFakeTimers();
  vi.mocked(loadStorms).mockReturnValue(new Promise(() => undefined));
  const waiting = loadStormAreas(START, 0);
  await vi.advanceTimersByTimeAsync(10_000);
  expect((await waiting).notices[0]).toContain('did not answer in time');
});
