import { expect, test } from 'vitest';
import { distanceNm } from '../position';
import { takeSamples } from './samples';

test('leaves no place of an area far from a sample', () => {
  const steps = Array.from({ length: 61 }, (_, i) => i / 60);
  const places = steps.flatMap((north) =>
    steps.map((east) => ({ latDeg: 40 + north, lonDeg: -70.5 + east })),
  );
  const samples = takeSamples({ places, fromUnixS: 1, untilUnixS: 9 }, { routeNm: 1, areaNm: 4 });
  expect(samples.length).toBeLessThan(places.length / 8);
  expect(samples[0]).toMatchObject({ timeUnixS: 1, untilUnixS: 9 });
  for (const place of places) {
    expect(Math.min(...samples.map((sample) => distanceNm(place, sample)))).toBeLessThan(6);
  }
});

test('takes a route in steps, each at one time', () => {
  const route = [0, 1].map((lonDeg) => ({ latDeg: 0, lonDeg, timeUnixS: lonDeg * 3600 }));
  const samples = takeSamples(route, { routeNm: 15, areaNm: 1 });
  expect(samples).toHaveLength(5);
  expect(samples[2]).toMatchObject({ lonDeg: 0.5, timeUnixS: 1800, untilUnixS: 1800 });
});
