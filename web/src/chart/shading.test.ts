import { expect, test } from 'vitest';
import { UNKNOWN, rasterFor, shadeWind, type Scene } from './shading';
import { westWind } from './testGrid';
import { windMapOf } from './windMap';

/** From 8 kn in the west to 18 in the east, and no wind known in the last column. */
const ROW = [8, 10, 12, 14, 16, 18, null];
const PLACE = { southDeg: 40, westDeg: -90, latStepDeg: 0.5 };
const GRID = westWind([ROW, ROW, ROW, ROW, ROW], PLACE);
const ALL: Scene = { southDeg: 30, northDeg: 50, westDeg: -100, eastDeg: -70, pxPerDeg: 30 };

function shapes(
  type: string,
  knots: number,
  { near = GRID, far = null as typeof GRID | null } = {},
) {
  const { features } = shadeWind(windMapOf({ near, far }, 0), ALL);
  const step = features.find(
    ({ geometry, properties }) => geometry.type === type && properties?.knots === knots,
  );
  return step?.geometry.coordinates ?? [];
}

/** The longitudes of all corners of a step. */
function lonsOf(...args: Parameters<typeof shapes>): number[] {
  const numbers = shapes(...args).flat(3);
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

test('marks everything without a forecast, so that it does not look like calm', () => {
  const lons = lonsOf('MultiPolygon', UNKNOWN);
  expect(Math.max(...lons) - Math.min(...lons)).toBeCloseTo(360);
  // The hole in it is the known part, from the first column to the last one but one.
  const edges = lonsOf('MultiLineString', UNKNOWN);
  expect(Math.min(...edges)).toBeGreaterThanOrEqual(-90.2);
  expect(Math.max(...edges)).toBeLessThanOrEqual(-84.8);
});

test('draws round edges, and no patch of strong wind is too small', () => {
  const calm = new Array<number>(9).fill(12);
  // A single point, and only just over the step.
  const near = westWind([calm, calm, calm, calm.with(4, 15.1), calm, calm, calm], {
    ...PLACE,
    lonStepDeg: 0.5,
  });
  const [[ring = []] = []] = shapes('MultiPolygon', 15, { near }) as unknown as number[][][][];
  expect(ring.length).toBeGreaterThan(4);
  const wide = westWind([calm, calm, calm, calm.with(4, 30), calm, calm, calm], {
    ...PLACE,
    lonStepDeg: 0.5,
  });
  const [[round = []] = []] = shapes('MultiPolygon', 15, {
    near: wide,
  }) as unknown as number[][][][];
  const turnsDeg = round.slice(1, -1).map((at, i) => {
    const [before = [], after = []] = [round[i], round[i + 2]];
    const angle = (from: number[], to: number[]) =>
      Math.atan2((to[1] ?? 0) - (from[1] ?? 0), (to[0] ?? 0) - (from[0] ?? 0));
    const turn = ((angle(at, after) - angle(before, at)) * 180) / Math.PI;
    return Math.abs(((turn + 540) % 360) - 180);
  });
  // The diamond of straight lines would turn by 90 at each of its corners.
  expect(Math.max(...turnsDeg)).toBeLessThan(45);
});

test('has the color of the wind at every point of the fine grid, however the chart is zoomed', () => {
  for (const pxPerDeg of [2, 20, 200, 2000]) {
    const scene = {
      ...ALL,
      southDeg: 40.3,
      northDeg: 41.2,
      westDeg: 269.2,
      eastDeg: 273,
      pxPerDeg,
    };
    const raster = rasterFor({ near: GRID, far: null }, scene);
    const perPoint = GRID.latStepDeg / raster.latStepDeg;
    const isWhole = (value: number) => Math.abs(value - Math.round(value)) < 1e-6;
    expect(isWhole(perPoint) || isWhole(1 / perPoint)).toBe(true);
    expect(isWhole((raster.southDeg - GRID.southDeg) / raster.latStepDeg)).toBe(true);
    expect(raster.southDeg).toBeLessThanOrEqual(40.3);
    expect(raster.westDeg).toBeLessThanOrEqual(-90 + 1e-9);
    expect(raster.westDeg + (raster.columns - 1) * raster.lonStepDeg).toBeGreaterThanOrEqual(-87);
  }
});
