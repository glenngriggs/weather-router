import { expect, test } from 'vitest';
import type { UncheckedLimit } from '../engine/engine';
import { pickRoute } from './findRoute';
import type { AnyBrokenLimit, RouteAnswer } from './plan';

const route = (minutes: number, more: Partial<RouteAnswer> = {}) =>
  ({
    departureUnixS: 0,
    finishUnixS: minutes * 60,
    searchedFinishUnixS: minutes * 60,
    brokenLimits: [],
    uncheckedLimits: [],
    touches: [],
    wrongSideMarks: [],
    withoutSails: null,
    notices: [],
    origin: null,
    ...more,
  }) as unknown as RouteAnswer;
const BROKEN = { brokenLimits: [{ limit: 'wind' } as AnyBrokenLimit] };
const UNCHECKED = { uncheckedLimits: [{ limit: 'gust' } as UncheckedLimit] };

test('takes the straight way if it is clearly faster, and says so', () => {
  const full = route(181);
  expect(pickRoute(full, route(173))).toMatchObject({
    finishUnixS: 173 * 60,
    origin:
      'Best is the straight way. The full search found only one that takes 8 minutes longer. This can be chance, because near patchy calms the search is only good to about an hour.',
  });
  expect(pickRoute(full, route(180.5))).toBe(full);
  expect(pickRoute(full, null)).toBe(full);
});

test('leaves the straight way if something speaks against it', () => {
  const full = route(181);
  for (const fault of [BROKEN, UNCHECKED, { wrongSideMarks: [0] }]) {
    expect(pickRoute(full, route(150, fault))).toBe(full);
  }
  const unchecked = route(181, UNCHECKED);
  expect(pickRoute(unchecked, route(150, UNCHECKED)).origin).toContain('the straight way');
});

test('takes a route whose check differs only if it is faster by both times', () => {
  const full = route(100);
  const checkedAt = (minutes: number) => route(90, { searchedFinishUnixS: minutes * 60 });
  expect(pickRoute(full, checkedAt(95)).finishUnixS).toBe(90 * 60);
  expect(pickRoute(full, checkedAt(101))).toBe(full);
});

test('takes a slower one that keeps the limits if the full search found none that does', () => {
  expect(pickRoute(route(100, BROKEN), route(120))).toMatchObject({
    finishUnixS: 120 * 60,
    origin: 'Best is the straight way. The full search found only one that breaks a limit.',
  });
});
