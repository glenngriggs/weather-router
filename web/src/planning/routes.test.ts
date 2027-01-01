import { expect, test } from 'vitest';
import type { TimedRouteAnswer, UncheckedLimit } from '../engine/engine';
import type { AnyBrokenLimit, Dangers, Question } from './plan';
import {
  describeBrokenLimit,
  describeDangers,
  nameDangers,
  nameLimits,
  noticesOf,
  toRoute,
} from './routes';

const at = (time: string) => Date.parse(time) / 1000;
const CHICAGO = 'America/Chicago';

test('says which limit is broken, where, when and by how much', () => {
  const gust: AnyBrokenLimit = {
    limit: 'gust',
    latDeg: 43.5,
    lonDeg: -87,
    timeUnixS: at('2026-07-11T19:00Z'),
    value: 38.4,
    allowed: 35,
    firstTimeUnixS: at('2026-07-11T19:00Z'),
  };
  const text = describeBrokenLimit(gust, CHICAGO, 'ft');
  expect(text).toMatch(/^It meets gusts of 38\.4 kn near 43.*N 87.*W, Sat 14:00 CDT\./);
  expect(text).toMatch(/Your limit is 35 kn\.$/);
  const earlier = { ...gust, firstTimeUnixS: at('2026-07-11T16:30Z') };
  expect(describeBrokenLimit(earlier, CHICAGO, 'ft')).toMatch(
    /Your limit is 35 kn, and it first goes past that Sat 11:30 CDT\.$/,
  );
  const waves: AnyBrokenLimit = { ...gust, limit: 'wavesFromBehind', value: 2.5, allowed: 1.83 };
  expect(describeBrokenLimit(waves, CHICAGO, 'ft')).toContain('waves from behind of 8');
  const barely: AnyBrokenLimit = { ...gust, limit: 'wind', value: 22.54, allowed: 22.5 };
  expect(describeBrokenLimit(barely, CHICAGO, 'ft')).toMatch(
    /^It meets wind of just over 22\.5 kn .* Your limit is 22\.5 kn\.$/,
  );
});

test('says when the night of an arrival ends', () => {
  const night: AnyBrokenLimit = {
    limit: 'nightArrival',
    latDeg: 43.5,
    lonDeg: -87,
    timeUnixS: at('2026-07-12T07:00Z'),
    sunriseUnixS: at('2026-07-12T10:22Z'),
  };
  expect(describeBrokenLimit(night, CHICAGO, 'ft')).toBe(
    'It arrives at night, Sun 02:00 CDT. The sun rises at Sun 05:22 CDT.',
  );
});

test('never says that a limit is kept if it was not checked', () => {
  const [gust, wavesOnTheBow] = [{ limit: 'gust' }, { limit: 'wavesOnTheBow' }] as [
    UncheckedLimit,
    UncheckedLimit,
  ];
  const broken = { limit: 'wind' } as AnyBrokenLimit;
  expect(nameLimits({ brokenLimits: [], uncheckedLimits: [] })).toBe('kept');
  expect(nameLimits({ brokenLimits: [], uncheckedLimits: [gust] })).toBe('not checked: gusts');
  expect(nameLimits({ brokenLimits: [broken], uncheckedLimits: [gust, wavesOnTheBow] })).toBe(
    'broken, not checked: gusts and waves on the bow',
  );
});

test('warns if the search and the check do not agree on the time', () => {
  expect(noticesOf({ finishUnixS: 1000, searchedFinishUnixS: 1005 }, 0)).toEqual([]);
  expect(noticesOf({ finishUnixS: 1000, searchedFinishUnixS: 1020 }, 0)).toEqual([
    'The check of this route differs by 2.0 percent. Do not rely on the arrival time.',
  ]);
});

const SAFE: Dangers = { touches: [], wrongSideMarks: [], withoutSails: null };
const NO_SAILS = {
  latDeg: 43.5,
  lonDeg: -87,
  timeUnixS: at('2026-07-11T19:00Z'),
  windKn: 34.2,
  firstTimeUnixS: at('2026-07-11T16:30Z'),
};

test('says why nobody should sail a route, with the place, the time and the wind', () => {
  expect(describeDangers(SAFE, CHICAGO)).toEqual([]);
  const dangers = {
    touches: [{ latDeg: 1, lonDeg: 2 }],
    wrongSideMarks: [1],
    withoutSails: NO_SAILS,
  };
  const [land, sails, mark] = describeDangers(dangers, CHICAGO);
  expect(land).toMatch(/^The route touches land or a closed area near 1.*Do not sail it\.$/);
  expect(sails).toMatch(
    /^The wind is too strong for any sails: 34 kn near 43.*N 87.*W, Sat 14:00 CDT\./,
  );
  expect(sails).toContain('It is first too strong Sat 11:30 CDT.');
  expect(sails).toMatch(/Do not sail it\.$/);
  expect(mark).toBe('The route passes mark 2 on the wrong side. Do not sail it.');
});

test('names the first moment without sails only if it is another one', () => {
  const withoutSails = { ...NO_SAILS, firstTimeUnixS: NO_SAILS.timeUnixS };
  const [sails] = describeDangers({ ...SAFE, withoutSails }, CHICAGO);
  expect(sails).not.toContain('first');
});

test('names the dangers in a few words for a table', () => {
  expect(nameDangers(SAFE)).toEqual([]);
  expect(nameDangers({ ...SAFE, touches: [NO_SAILS] })).toEqual(['touches land']);
  expect(nameDangers({ ...SAFE, withoutSails: NO_SAILS })).toEqual(['no sails for the wind']);
  expect(nameDangers({ ...SAFE, wrongSideMarks: [0] })).toEqual(['wrong side of a mark']);
});

test('keeps the dangers of the answer on the route', () => {
  const dangers = { touches: [NO_SAILS], wrongSideMarks: [1], withoutSails: NO_SAILS };
  const answer = { ...dangers, finishUnixS: 2, searchedFinishUnixS: 2, brokenLimits: [] };
  const question = {
    departureUnixS: 1,
    course: { finish: NO_SAILS },
  } as unknown as Question;
  expect(toRoute(answer as unknown as TimedRouteAnswer, question)).toMatchObject(dangers);
});
