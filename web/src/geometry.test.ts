import { describe, expect, it } from 'vitest';
import { areaOf, distanceToAreaNm, distanceToWayNm, hullAround, sampleRoute } from './geometry';

/** A square with corners at 178 E and 178 W, as map services write it. */
const ACROSS_DATE_LINE = areaOf({
  type: 'Polygon',
  coordinates: [
    [
      [178, 50],
      [-178, 50],
      [-178, 54],
      [178, 54],
      [178, 50],
    ],
  ],
});

describe('distanceToAreaNm', () => {
  it('is 0 inside and grows outside', () => {
    expect(distanceToAreaNm({ latDeg: 52, lonDeg: 179 }, ACROSS_DATE_LINE)).toBe(0);
    expect(distanceToAreaNm({ latDeg: 52, lonDeg: -179 }, ACROSS_DATE_LINE)).toBe(0);
    expect(distanceToAreaNm({ latDeg: 49, lonDeg: 180 }, ACROSS_DATE_LINE)).toBeCloseTo(60);
    const cos52 = 0.6157;
    const east = distanceToAreaNm({ latDeg: 52, lonDeg: -177 }, ACROSS_DATE_LINE);
    expect(east).toBeCloseTo(60 * cos52, 1);
    expect(distanceToAreaNm({ latDeg: 52, lonDeg: 0 }, ACROSS_DATE_LINE)).toBeGreaterThan(1000);
  });

  it('leaves out holes', () => {
    const square = (halfWidth: number): [number, number][] => [
      [-halfWidth, -halfWidth],
      [halfWidth, -halfWidth],
      [halfWidth, halfWidth],
      [-halfWidth, halfWidth],
    ];
    const area = [square(2), square(1)];
    expect(distanceToAreaNm({ latDeg: 0, lonDeg: 0 }, area)).toBeCloseTo(60);
    expect(distanceToAreaNm({ latDeg: 0, lonDeg: 1.5 }, area)).toBe(0);
  });
});

it('measures the distance to a way with one or more places', () => {
  const place = { latDeg: 1, lonDeg: 0 };
  expect(distanceToWayNm(place, [{ latDeg: 0, lonDeg: 0 }])).toBeCloseTo(60);
  const west = { latDeg: 0, lonDeg: -5 };
  expect(distanceToWayNm(place, [west, { latDeg: 0, lonDeg: 5 }])).toBeCloseTo(60);
});

it('samples a route across the date line with its times', () => {
  const route = [
    { latDeg: 0, lonDeg: 179.5, timeUnixS: 0 },
    { latDeg: 0, lonDeg: -179.5, timeUnixS: 3600 },
  ];
  const samples = sampleRoute(route, 15.1);
  expect(samples.map(({ lonDeg }) => lonDeg)).toEqual([179.5, 179.75, -180, -179.75, -179.5]);
  expect(samples.map(({ timeUnixS }) => timeUnixS)).toEqual([0, 900, 1800, 2700, 3600]);
});

it('draws a hull around two areas on both sides of the date line', () => {
  const triangle = (lonDeg: number): [number, number][] => [
    [lonDeg, 0],
    [lonDeg + 0.4, 0],
    [lonDeg + 0.2, 1],
  ];
  const hull = hullAround([...triangle(179.5), ...triangle(-179.9)]);
  const lonsDeg = hull.map(([lonDeg]) => lonDeg);
  expect(Math.max(...lonsDeg) - Math.min(...lonsDeg)).toBeCloseTo(1);
  expect(hull).toHaveLength(4);
});
