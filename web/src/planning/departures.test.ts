import { expect, test } from 'vitest';
import { UTC } from '../format/times';
import { departureTimes, explainDeparture, pickDeparture } from './departures';
import type { UncheckedLimit } from '../engine/engine';
import type { AnyBrokenLimit, Departure, SailedDeparture } from './plan';

const HOUR_S = 3600;

/** Leaves after some hours, in 12 kn of wind. */
function leaving(afterHours: number, hours: number, more: object = {}): SailedDeparture {
  return {
    departureUnixS: afterHours * HOUR_S,
    finishUnixS: (afterHours + hours) * HOUR_S,
    brokenLimits: [],
    uncheckedLimits: [],
    touches: [],
    wrongSideMarks: [],
    withoutSails: null,
    notices: [],
    problem: null,
    averages: { windKn: 12, currentHelpKn: 0 },
    summary: {
      sailedNm: 200,
      strongestWindKn: 20,
      strongestGustKn: null,
      highestWavesM: null,
      upwindShare: 0.1,
      motoringHours: 0,
      tacks: 0,
      gybes: 0,
      sailChanges: 0,
    },
    ...more,
  };
}

const BROKEN = [{ limit: 'gust' }] as AnyBrokenLimit[];

test('lists the times from the first to the last', () => {
  const window = { firstUnixS: 0, lastUnixS: 7 * HOUR_S, everyHours: 3 as const };
  expect(departureTimes(window)).toEqual([0, 3 * HOUR_S, 6 * HOUR_S]);
  expect(departureTimes({ ...window, lastUnixS: 47 * HOUR_S, everyHours: 1 })).toHaveLength(48);
  expect(() => departureTimes({ ...window, lastUnixS: -1 })).toThrow('before the first one');
});

test('picks the first of those that a quick search cannot tell apart', () => {
  const [slow, first, fastest] = [leaving(0, 22), leaving(1, 20.1), leaving(2, 20)];
  expect(pickDeparture([slow, first, fastest])).toBe(first);
});

test('never picks one that breaks a limit, that nobody should sail or that has no route', () => {
  const good = leaving(3, 25);
  const departures: Departure[] = [
    leaving(0, 20, { brokenLimits: BROKEN }),
    leaving(1, 20, { touches: [{ latDeg: 1, lonDeg: 2 }] }),
    leaving(1, 20, { wrongSideMarks: [0] }),
    leaving(1, 20, { withoutSails: { windKn: 34 } }),
    { departureUnixS: 2 * HOUR_S, problem: 'The forecast ends.' },
    good,
  ];
  expect(pickDeparture(departures)).toBe(good);
  expect(explainDeparture(departures, good, UTC)).toEqual([
    'It is the only time to leave that fits.',
    '4 of the 6 times to leave break a limit or are not safe to sail.',
  ]);
  expect(explainDeparture([leaving(1, 20, { wrongSideMarks: [0] }), good], good, UTC)[1]).toBe(
    '1 of the 2 times to leave breaks a limit or is not safe to sail.',
  );
  expect(pickDeparture(departures.slice(0, 5))).toBeNull();
  expect(explainDeparture(departures.slice(0, 5), null, UTC)).toEqual([
    'None of the 5 times to leave keeps your limits on a route that is safe to sail.',
  ]);
});

test('never picks one with unchecked limits before one that keeps them all', () => {
  const unchecked = leaving(0, 18, { uncheckedLimits: [{ limit: 'gust' }] as UncheckedLimit[] });
  const kept = leaving(3, 20);
  const departures = [unchecked, kept, leaving(6, 23)];
  expect(pickDeparture(departures)).toBe(kept);
  expect(explainDeparture(departures, kept, UTC)).toEqual([
    'Leaving Thu 03:00 beats Thu 06:00 by 3h00.',
    'For 1 of the 3 times to leave, not every limit could be checked.',
  ]);
  expect(pickDeparture([unchecked])).toBe(unchecked);
  expect(explainDeparture([unchecked], unchecked, UTC)).toEqual([
    'It is the only time to leave that fits.',
    'For none of the times to leave could every limit be checked.',
  ]);
});

test('says what waiting is worth', () => {
  const best = leaving(3, 20);
  const departures = [leaving(0, 22, { averages: { windKn: 9, currentHelpKn: 0 } }), best];
  expect(explainDeparture(departures, best, UTC)).toEqual([
    'Leaving Thu 03:00 beats Thu 00:00 by 2h00.',
    'It has more wind, 12 kn on average against 9.',
  ]);
});

test('sets leaving at the first time against the slowest', () => {
  const best = leaving(0, 20);
  expect(
    explainDeparture([best, leaving(1, 21), leaving(2, 23)], best, 'America/New_York')[0],
  ).toBe('Leaving Wed 19:00 beats Wed 21:00 by 3h00.');
});
