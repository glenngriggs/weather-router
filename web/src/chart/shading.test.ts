import { expect, test } from 'vitest';
import { shadeWind } from './shading';
import type { WindGrid } from './windGrid';

/** From 8 kn in the west to 18 in the east, and no wind known in the last column. */
const ROW = [80, 100, 120, 140, 160, 180, null];
const GRID: WindGrid = {
  southDeg: 40,
  westDeg: -90,
  latStepDeg: 0.5,
  lonStepDeg: 1,
  rows: 5,
  columns: 7,
  firstUnixS: 0,
  hours: 1,
  toEast: [ROW, ROW, ROW, ROW, ROW].flat(),
  toNorth: new Array<number>(35).fill(0),
};

/** The longitudes of all corners of a step. */
function lonsOf(type: string, knots: number): number[] {
  const step = shadeWind(GRID, 0).features.find(
    ({ geometry, properties }) => geometry.type === type && properties?.knots === knots,
  );
  const numbers = (step?.geometry.coordinates ?? []).flat(3);
  return numbers.filter((_, i) => i % 2 === 0);
}

test('starts each step where the wind has that speed', () => {
  const westOf = (knots: number) => {
    const lons = lonsOf('MultiPolygon', knots);
    return lons.length > 0 ? Math.min(...lons) : null;
  };
  expect(westOf(10)).toBeCloseTo(-89);
  expect(westOf(15)).toBeCloseTo(-86.5);
  expect(westOf(20)).toBeNull();
});

test('does not shade where the wind is not known', () => {
  expect(Math.max(...lonsOf('MultiPolygon', 10))).toBeLessThanOrEqual(-84.5);
});

test('draws an edge where the wind changes and not where the grid ends', () => {
  const lons = lonsOf('MultiLineString', 15);
  expect(lons.length).toBeGreaterThan(1);
  for (const lon of lons) expect(lon).toBeCloseTo(-86.5);
});
