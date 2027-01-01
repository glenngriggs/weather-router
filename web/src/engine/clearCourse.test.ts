import { expect, test } from 'vitest';
import { crossesArea } from '../geometry';
import { sailLegs } from '../page/testTrack';
import { splitLegs } from './clearCourse';

/** Around an island: north, east and south again. */
const track = sailLegs([
  { headingDeg: 0, minutes: 60 },
  { headingDeg: 90, minutes: 60 },
  { headingDeg: 180, minutes: 60 },
]);
const last = track.length - 1;
const ISLAND = [
  { latDeg: -0.01, lonDeg: 0.01 },
  { latDeg: 0.08, lonDeg: 0.01 },
  { latDeg: 0.08, lonDeg: 0.09 },
  { latDeg: -0.01, lonDeg: 0.09 },
];

test('takes more points of the track where a straight leg would go over land', () => {
  const isClear = (from: (typeof track)[0], to: (typeof track)[0]) =>
    !crossesArea(from, to, ISLAND);
  const points = splitLegs(track, [0, last], isClear);
  expect(points.length).toBeGreaterThan(3);
  expect(points.length).toBeLessThan(8);
  for (const [i, point] of points.slice(1).entries()) {
    const [from, to] = [track[points[i] ?? 0], track[point]];
    expect(from && to && isClear(from, to)).toBe(true);
  }
});

test('leaves a clear leg alone, and never goes below single steps of the track', () => {
  expect(splitLegs(track, [0, 60, last], () => true)).toEqual([0, 60, last]);
  expect(splitLegs(track, [0, last], () => false)).toEqual(track.map((_, i) => i));
});
