import { expect, test } from 'vitest';
import { roundNumbers, thinRoute } from './exampleFile';
import { trackPoint } from './testTrack';

test('keeps every third point and the last one, and finds the marks again', () => {
  const track = Array.from({ length: 11 }, (_, i) => trackPoint({ timeUnixS: i }));
  const thin = thinRoute({ track, markPoints: [6] }, 3);
  expect(thin.track.map(({ timeUnixS }) => timeUnixS)).toEqual([0, 3, 6, 9, 10]);
  expect(thin.markPoints).toEqual([2]);
});

test('rounds positions to 10 meters and times to seconds', () => {
  const value = { latDeg: 41.123456, windKn: 12.34567, madeUnixS: 1000.4, name: 'Best' };
  expect(JSON.stringify(value, roundNumbers)).toBe(
    '{"latDeg":41.1235,"windKn":12.346,"madeUnixS":1000,"name":"Best"}',
  );
});
