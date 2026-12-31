import { expect, test } from 'vitest';
import { distanceNm, pointsBetween } from './position';

test('follows the shortest way, which bends towards the pole', () => {
  const [from, to] = [
    { latDeg: 45, lonDeg: 0 },
    { latDeg: 45, lonDeg: 90 },
  ];
  // Two arrows of length 1 at 45 degrees north add up to one that points 54.74 degrees north.
  const [middle, end] = pointsBetween(from, to, 1900);
  expect(middle?.latDeg).toBeCloseTo(54.7356, 3);
  expect(middle?.lonDeg).toBeCloseTo(45);
  expect(end).toEqual(to);
});

test('puts points close enough together, also across the date line', () => {
  const from = { latDeg: 0, lonDeg: 179 };
  const points = [from, ...pointsBetween(from, { latDeg: 0, lonDeg: -179 }, 50)];
  expect(points).toHaveLength(4);
  points.slice(1).forEach((to, i) => {
    expect(distanceNm(points[i] ?? to, to)).toBeCloseTo(40);
  });
});

test('gives just the end of a short way', () => {
  const to = { latDeg: 0.1, lonDeg: 0 };
  expect(pointsBetween({ latDeg: 0, lonDeg: 0 }, to, 50)).toEqual([to]);
});
