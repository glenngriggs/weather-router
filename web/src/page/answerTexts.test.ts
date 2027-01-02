import { expect, test } from 'vitest';
import {
  describeBoatSpeeds,
  describeDoubt,
  describeEnsembleWind,
  describeExample,
  describeLimits,
  describeRuns,
  describeUncheckedLimit,
  explainNone,
  furthestCell,
} from './answerTexts';
import type { OtherRoute, Route } from '../planning/plan';
import { boatOf } from './boats';
import { NO_OWN_LIMITS } from './settings';

const utcS = (text: string) => Date.parse(text) / 1000;
const F31R = boatOf('f-31r');
const checkedBoat = {
  ...F31R,
  check: {
    grade: null,
    error: 0.172,
    races: [],
    performance: { race: 0.97, passage: 0.79, day_sail: 0.74 },
    performance_is_guessed: false,
  },
};

test('names each model run in UTC', () => {
  const runs = [
    { model: 'HRRR', timeUnixS: utcS('2026-07-11T06:00Z') },
    { model: 'ECMWF', timeUnixS: utcS('2026-07-11T00:00Z') },
  ];
  expect(describeRuns(runs)).toBe('HRRR run Sat 06:00 UTC, ECMWF run Sat 00:00 UTC');
});

test('never leaves out the missing grade, the error or a guess', () => {
  expect(describeBoatSpeeds(checkedBoat, 'race')).toBe(
    'Boat speeds: F-31R table for racing weight, no grade, race times 17.2% off. We use 97 percent of it, from its race results.',
  );
  expect(describeBoatSpeeds(checkedBoat, 'passage')).toContain(
    'loaded weight, no grade, race times 17.2% off. We use 79 percent of it, from its race results less a guess',
  );
  const guessed = { ...checkedBoat, check: { ...checkedBoat.check, performance_is_guessed: true } };
  expect(describeBoatSpeeds(guessed, 'daySail')).toContain('We use 74 percent of it, a guess.');
});

test('says where every limit comes from', () => {
  expect(describeLimits(F31R, NO_OWN_LIMITS, 'ft')).toBe(
    "wind 25 kn (from the owner's manual), gusts 35 kn (from the owner's manual), waves none, the manual gives none, arrival at night allowed",
  );
  const own = {
    limits: { gustKn: 30, waveHeightM: 1.8288, wavesFromBehindM: 1 },
    avoidsNightArrival: true,
    motoring: { belowKn: 3, speedKn: 5.5 },
  };
  expect(describeLimits(F31R, own, 'ft')).toBe(
    "wind 25 kn (from the owner's manual), gusts 30 kn (set by you), waves 6.0 ft (set by you, the manual gives none), waves from behind 3.3 ft (set by you), arrival in daylight only, engine at 5.5 kn where the boat sails under 3.0 kn",
  );
});

test('never rounds a wind limit up', () => {
  const own = { ...NO_OWN_LIMITS, limits: { windKn: 22.5 } };
  expect(describeLimits(F31R, own, 'ft')).toContain('wind 22.5 kn (set by you)');
});

test('names a limit that could not be checked', () => {
  const unchecked = { limit: 'gust', timeUnixS: utcS('2026-07-11T06:00Z'), latDeg: 0, lonDeg: 0 };
  expect(describeUncheckedLimit(unchecked as never, 'UTC')).toBe(
    'Your limit for gusts was not checked everywhere. From Sat 06:00 UTC the forecast has parts without gusts.',
  );
  expect(describeUncheckedLimit({ ...unchecked, limit: 'wavesOnTheBow' }, 'UTC')).toContain(
    'parts without waves',
  );
});

test('finds how far out a day sail can go', () => {
  const cell = (lonDeg: number) => ({ latDeg: 0, lonDeg, earliestArrivalUnixS: 0, spareS: 0 });
  const start = { latDeg: 0, lonDeg: 0 };
  expect(furthestCell({ cells: [0.1, -0.5, 0.3].map(cell) }, start)).toMatchObject({
    lonDeg: -0.5,
  });
  expect(furthestCell({ cells: [] }, start)).toBeNull();
});

test('gives the example its full date', () => {
  expect(describeExample(utcS('2026-12-31T12:00Z'), 'America/New_York')).toBe(
    'Example, from the forecast of Thu 31 Dec 2026.',
  );
});

test('explains "none" only where the table says it, and without limits in a race', () => {
  const full = { averageS: 1, eightInTenS: 1, worstS: 1 };
  expect(explainNone([full], 'race')).toBe('');
  expect(explainNone([full, { ...full, worstS: null }], 'race')).toBe(
    'None: in too many of the forecasts the boat does not arrive safely before the wind ends.',
  );
  expect(explainNone([{ ...full, eightInTenS: null }], 'passage')).toBe(
    'None: in too many of the forecasts the boat does not arrive safely before the wind ends, or breaks a limit.',
  );
});

const HOUR_S = 3600;
/** In steady wind. */
const route = (hours: number, windKn = 12) =>
  ({
    departureUnixS: 0,
    finishUnixS: hours * HOUR_S,
    track: [0, hours].map((hour) => ({
      latDeg: 0,
      lonDeg: hour,
      timeUnixS: hour * HOUR_S,
      windKn,
    })),
  }) as unknown as Route;
const only = (model: string, hours: number) =>
  ({ name: `${model} only`, route: route(hours), problem: null }) as unknown as OtherRoute;
const STRAIGHT = { ...only('', 90), name: 'Straight' };

test('says at the top if one model alone takes more than a tenth longer or shorter', () => {
  expect(describeDoubt(route(34.2), [only('ECMWF', 40.4), STRAIGHT])).toEqual({
    title: 'The forecasts do not agree.',
    details:
      'The best route takes 34h12, and with the wind of ECMWF only it takes 40h24. Nobody knows yet which is right.',
  });
  expect(describeDoubt(route(40), [only('GFS', 34)])?.details).toContain(
    'with the wind of GFS only',
  );
  expect(describeDoubt(route(34), [only('ECMWF', 37), STRAIGHT])).toBeNull();
  const failed = { name: 'ECMWF only', route: null, problem: 'It ends.' } as unknown as OtherRoute;
  expect(describeDoubt(route(34), [failed, STRAIGHT])).toEqual({
    title: 'With the wind of ECMWF only, no route was found.',
    details: 'It ends. So no second forecast stands behind the best route.',
  });
  expect(describeDoubt(route(34), [])).toBeNull();
});

test('says whose wind the ensemble has, and sets it against that of the best route', () => {
  const ecmwf = [only('ECMWF', 40.4), STRAIGHT];
  expect(describeEnsembleWind(11.9, route(34.2, 14.2), ecmwf)).toEqual([
    "These times, also the 8 in 10, come from ECMWF's own forecasts only. Their wind is lighter here than that of the best route, 11.9 against 14.2 kn on average, and nobody knows yet which is right.",
    'One search with ECMWF only takes 40h24, the best route 34h12.',
  ]);
  expect(describeEnsembleWind(16, route(34.2, 14.2), ecmwf)[0]).toContain('wind is stronger here');
  expect(describeEnsembleWind(14, route(34.2, 14.2), [])).toEqual([
    "These times, also the 8 in 10, come from ECMWF's own forecasts only. Their wind is about as strong here as that of the best route, 14.0 against 14.2 kn on average.",
  ]);
});
