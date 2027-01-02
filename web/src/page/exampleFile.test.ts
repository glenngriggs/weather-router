import { expect, test } from 'vitest';
import { westWind } from '../chart/testGrid';
import { packWind, roundNumbers, thinRoute, unpackWind } from './exampleFile';
import { trackPoint } from './testTrack';

test('keeps every third point and the last one, and finds the marks again', () => {
  const track = Array.from({ length: 11 }, (_, i) => trackPoint({ timeUnixS: i }));
  const thin = thinRoute({ track, markPoints: [6] }, 3);
  expect(thin.track.map(({ timeUnixS }) => timeUnixS)).toEqual([0, 3, 6, 9, 10]);
  expect(thin.markPoints).toEqual([2]);
});

test('packs the wind and finds it again in the same step of the shading, with its gaps', () => {
  const wind = westWind([
    [0, 14.95, null],
    [15, 20.19, 9.9],
  ]);
  const packed = packWind(wind);
  expect(packed.speeds).toEqual([0, 74, null, 1, 25, -51]);
  expect(packed.directions).toEqual([27, 0, null, 0, 0, 0]);
  const { speedsKn, fromDeg, ...grid } = unpackWind(packed);
  expect(Array.from(speedsKn, (knots) => Number(knots.toFixed(1)))).toEqual([
    0.1,
    14.9,
    NaN,
    15.1,
    20.1,
    9.9,
  ]);
  expect([...fromDeg]).toEqual([275, 275, NaN, 275, 275, 275]);
  expect({ ...wind, ...grid }).toEqual(wind);
});

test('rounds positions to 10 meters and times to seconds', () => {
  const value = { latDeg: 41.123456, windKn: 12.34567, madeUnixS: 1000.4, name: 'Best' };
  expect(JSON.stringify(value, roundNumbers)).toBe(
    '{"latDeg":41.1235,"windKn":12.346,"madeUnixS":1000,"name":"Best"}',
  );
});
