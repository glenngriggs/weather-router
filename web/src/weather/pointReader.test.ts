import { afterEach, expect, it, vi } from 'vitest';
import { openMeteoBucket } from './bucket';
import { nearestPoint } from './cropping';
import { readAtPlaces } from './pointReader';
import { FakeBucket } from './testFiles/fakeBucket';
import type { Grid } from './windFile';

afterEach(() => vi.unstubAllGlobals());

/** The grid of the test files, see make_test_files.py. */
const GRID: Grid = {
  kind: 'lat_lon',
  first_lat_deg: -25,
  lat_step_deg: 10,
  first_lon_deg: -180,
  lon_step_deg: 30,
  model_rows: 6,
  model_columns: 12,
  wraps: true,
};

it('reads all hours at the grid point nearest to each place', async () => {
  const bucket = new FakeBucket();
  vi.stubGlobal('fetch', bucket.fetch);
  bucket.uploadTestFile('u.om', 'u');
  const file = await openMeteoBucket.findFile('u.om');
  if (!file) throw new Error('no file');
  const places = [
    { latDeg: -14, lonDeg: -122 },
    { latDeg: 60, lonDeg: 0 },
    { latDeg: 23, lonDeg: 91 },
  ];
  const model = { name: 'test', grid: GRID };
  const read = await readAtPlaces(model, file, 'u', 'm/s', places);
  expect(read.timesUnixS).toHaveLength(3);
  // 10 * hour + row + column / 100
  expect(Array.from(read.places[0] ?? [], (value) => value.toFixed(2))).toEqual([
    '1.02',
    '11.02',
    '21.02',
  ]);
  expect(read.places[1]).toBeNull();
  expect(read.places[2]?.[0]).toBeCloseTo(5.09);
});

it('finds points on the grid of ECMWF, where rows have different lengths', () => {
  const grid: Grid = { kind: 'reduced_gaussian', n: 1280 };
  // The first row has 20 points, the second 24.
  expect(nearestPoint(grid, { latDeg: 90, lonDeg: 37 })).toEqual({ row: 0, column: 2 });
  expect(nearestPoint(grid, { latDeg: 89.875, lonDeg: -14 })).toEqual({ row: 0, column: 43 });
  expect(nearestPoint(grid, { latDeg: -90, lonDeg: -1 })).toEqual({ row: 0, column: 6599660 });
});
