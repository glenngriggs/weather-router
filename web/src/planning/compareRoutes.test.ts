import { expect, test } from 'vitest';
import { compareWithStraight, describeTrials } from './compareRoutes';
import type { UncheckedLimit } from '../engine/engine';
import type { AnyBrokenLimit, Route, RouteAnswer, Trial } from './plan';

const route = (hours: number, more: Partial<Route> = {}) =>
  ({
    departureUnixS: 0,
    finishUnixS: hours * 3600,
    searchedFinishUnixS: hours * 3600,
    track: [],
    brokenLimits: [],
    uncheckedLimits: [],
    touches: [],
    wrongSideMarks: [],
    withoutSails: null,
    notices: [],
    ...more,
  }) as unknown as Route;
const answer = (hours: number, more: Partial<RouteAnswer> = {}) =>
  ({ ...route(hours), origin: null, ...more }) as RouteAnswer;
const LIMIT = { limit: 'wind' } as AnyBrokenLimit;
const GUSTS = { limit: 'gust' } as UncheckedLimit;

test('says so if Straight is faster, and what speaks against it', () => {
  const reasonsFor = (straight: Route, best = answer(10)) =>
    compareWithStraight(best, straight).reasons;
  expect(reasonsFor(route(9))).toEqual(['Straight is 1h00 faster.']);
  expect(reasonsFor(route(9, { wrongSideMarks: [0], brokenLimits: [LIMIT] }))).toEqual([
    'Straight is 1h00 faster. Do not take it: breaks a limit, wrong side of a mark.',
  ]);
  expect(reasonsFor(route(9, { searchedFinishUnixS: 10 * 3600 }))).toEqual([
    'Straight is 1h00 faster. But its check gives a later time, so that is not certain.',
  ]);
  expect(reasonsFor(route(9, { uncheckedLimits: [GUSTS] }))[0]).toContain('not checked: gusts');
  expect(reasonsFor(route(9), answer(9, { origin: 'Best is the straight way.' }))).toEqual([]);
});

const trial = (name: string, side: string): Trial => ({
  name,
  side,
  finishUnixS: 0,
  faults: [],
  problem: null,
});

test('says that the side changes only if a change of boat or wind does it', () => {
  const [east, west] = [trial('Nothing changed', 'east side'), trial('Less wind', 'west side')];
  expect(describeTrials([east, west], 'east side')).toEqual({
    changesSide: true,
    summary: 'The best side changes from east side. Less wind: west side.',
  });
  expect(describeTrials([east, trial('Less wind', 'east side')], 'east side')).toEqual({
    changesSide: false,
    summary: 'The best side stays the same if boat or wind differ by 10 percent.',
  });
});

test('says so if a quick search takes the other side with nothing changed', () => {
  const trials = [trial('Nothing changed', 'east side'), trial('Less wind', 'east side')];
  expect(describeTrials(trials, 'west side')).toEqual({
    changesSide: false,
    summary:
      'The best route goes by the west side, but these quick searches take the east side even with nothing changed. The two are close.',
  });
});
