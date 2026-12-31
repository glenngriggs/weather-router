import { expect, test } from 'vitest';
import { isNight, nextSunrise } from './sun';

const at = (time: string) => Date.parse(time) / 1000;
const MINUTE_S = 60;

/** Rise and set to the minute, from https://aa.usno.navy.mil/api/rstt/oneday, read 2026-12-31. */
const PUBLISHED = [
  {
    name: 'Chicago',
    latDeg: 41.88,
    lonDeg: -87.63,
    up: '2026-12-21T13:15Z',
    down: '2026-12-21T22:23Z',
  },
  {
    name: 'Honolulu',
    latDeg: 21.31,
    lonDeg: -157.86,
    up: '2026-06-21T15:50Z',
    down: '2026-06-21T05:16Z',
  },
  {
    name: 'Sydney',
    latDeg: -33.87,
    lonDeg: 151.21,
    up: '2026-03-20T19:59Z',
    down: '2026-03-20T08:07Z',
  },
];

test.each(PUBLISHED)('the sun rises and sets on time in $name', ({ up, down, ...place }) => {
  expect(isNight(place, at(up) - 2 * MINUTE_S)).toBe(true);
  expect(isNight(place, at(up) + 2 * MINUTE_S)).toBe(false);
  expect(isNight(place, at(down) - 2 * MINUTE_S)).toBe(false);
  expect(isNight(place, at(down) + 2 * MINUTE_S)).toBe(true);
});

test('finds the sunrise that ends a night', () => {
  const [chicago] = PUBLISHED;
  const sunrise = nextSunrise(chicago ?? { latDeg: 0, lonDeg: 0 }, at('2026-12-21T04:00Z'));
  expect(Math.abs((sunrise ?? 0) - at('2026-12-21T13:15Z'))).toBeLessThanOrEqual(2 * MINUTE_S);
});

test('knows no sunrise in the polar night of Tromso', () => {
  expect(nextSunrise({ latDeg: 69.65, lonDeg: 18.96 }, at('2026-12-21T11:00Z'))).toBeNull();
});
