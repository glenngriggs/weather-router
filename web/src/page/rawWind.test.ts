import { expect, test } from 'vitest';
import type { DaySailArea, RouteAnswer } from '../planning/plan';
import type { Basis } from './answer.svelte';
import { describeHabits, describeWind } from './rawWind';
import { trackPoint } from './testTrack';

const HOUR_S = 3600;
const RUN_TIME = Date.parse('2026-12-31T12:00Z') / 1000;
const MILWAUKEE = { latDeg: 43, lonDeg: -87.2 };
const MONTEREY = { latDeg: 36.5, lonDeg: -122.5 };
const NEWPORT = { latDeg: 41.2, lonDeg: -71 };
const HRRR = { model: 'HRRR', timeUnixS: RUN_TIME };
const ECMWF = { model: 'ECMWF', timeUnixS: RUN_TIME };
const FILE = new Uint8Array();

const at = (place: typeof MILWAUKEE, hour: number) =>
  trackPoint({ ...place, timeUnixS: RUN_TIME + hour * HOUR_S, windKn: 14, windFromDeg: 210 });
const heading = (deg: number) => String(Math.round(deg));

function asked(more: Partial<RouteAnswer> = {}, correctsHabits = true) {
  const route = { track: [], runs: [HRRR, ECMWF], windFiles: [FILE, FILE], ...more };
  return { plan: { question: { correctsHabits } }, route, area: null } as unknown as Basis;
}

test('shows the raw wind next to the one that was used, where they differ', () => {
  const wind = (...[place, hour]: Parameters<typeof at>) =>
    describeWind(at(place, hour), asked(), heading);
  expect(wind(MILWAUKEE, 24)).toBe('14 kn from 210, raw 14 kn from 218');
  expect(wind(MILWAUKEE, 3)).toBe('14 kn from 210, raw 14 kn from 214');
  expect(wind(MONTEREY, 24)).toBe('14 kn from 210, raw 15 kn from 210');
  expect(wind(NEWPORT, 24)).toBe('14 kn from 210');
  expect(wind(MILWAUKEE, 0)).toBe('14 kn from 210');
});

test('knows how much of the wind is from HRRR', () => {
  const late = at(MILWAUKEE, 45);
  // Three of the last six hours are left, so half of the wind is from the next model.
  expect(describeWind(late, asked(), heading)).toBe('14 kn from 210, raw 14 kn from 214');
  const alone = asked({ windFiles: [FILE], runs: [HRRR] });
  expect(describeWind(late, alone, heading)).toBe('14 kn from 210, raw 14 kn from 218');
  expect(describeWind(at(MILWAUKEE, 60), asked(), heading)).toBe('14 kn from 210');
  const without = asked({ runs: [ECMWF], windFiles: [FILE] });
  expect(describeWind(at(MILWAUKEE, 24), without, heading)).toBe('14 kn from 210');
});

test('shows one wind if nothing was corrected', () => {
  expect(describeWind(at(MILWAUKEE, 24), asked({}, false), heading)).toBe('14 kn from 210');
  expect(describeHabits(asked({ track: [at(MILWAUKEE, 24)] }, false))).toEqual([]);
});

test('names each region on the route where the wind was corrected, once', () => {
  const lake = [at(MILWAUKEE, 20), at(MILWAUKEE, 21)];
  expect(describeHabits(asked({ track: lake }))).toEqual([
    'On the Great Lakes HRRR usually has the wind too far clockwise, so we turned it back by up to 8.4 degrees. You can switch this off in the settings.',
  ]);
  expect(describeHabits(asked({ track: [at(MONTEREY, 20)] }))).toEqual([
    'On the West Coast HRRR usually has too much wind, so we took off up to 6.4 percent. You can switch this off in the settings.',
  ]);
  expect(describeHabits(asked({ track: [at(NEWPORT, 20)] }))).toEqual([]);
});

test('names the region of a day sail without a route', () => {
  const cells = [{ ...MILWAUKEE, earliestArrivalUnixS: RUN_TIME + 20 * HOUR_S, spareS: 0 }];
  const area = { cells, runs: [HRRR, ECMWF], windFiles: [FILE, FILE] } as unknown as DaySailArea;
  expect(describeHabits({ ...asked(), route: null, area })).toHaveLength(1);
});
