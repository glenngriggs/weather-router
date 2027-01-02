import { expect, test } from 'vitest';
import { gridLines, gridNames, lineOf, outlineOf } from './chartShapes';

const at = (latDeg: number, lonDeg: number) => ({ latDeg, lonDeg });

test('draws a line over the date line without going around the earth', () => {
  const { coordinates } = lineOf([at(0, 179), at(1, -179), at(2, 178)], 'x').geometry;
  expect(coordinates.map(([lon]) => lon)).toEqual([179, 181, 178]);
});

test('puts one outline around cells, also where their rows do not line up', () => {
  const cell = (row: number, column: number) => ({
    ...at((row + 0.5) / 60, (column + 0.5) / 60),
    earliestArrivalUnixS: 0,
    spareS: 0,
  });
  const cells = [0, 1, 2, 3].flatMap((column) => [cell(0, column), cell(1, column + 0.4)]);
  const { coordinates } = outlineOf([{ cellNm: 1, cells }]).geometry;
  expect(coordinates).toHaveLength(1);
  expect(coordinates[0]).toHaveLength(1);
  const lats = (coordinates[0]?.[0] ?? []).map(([, lat = 0]) => lat * 60);
  const lons = (coordinates[0]?.[0] ?? []).map(([lon = 0]) => lon * 60);
  expect(Math.min(...lats)).toBeCloseTo(0, 5);
  expect(Math.max(...lats)).toBeCloseTo(2, 5);
  expect(Math.min(...lons)).toBeCloseTo(0, 5);
  expect(Math.max(...lons)).toBeGreaterThan(4);
  expect(Math.max(...lons)).toBeLessThan(5.1);
});

test('keeps a hole in an area, such as an island', () => {
  const cells = [0, 1, 2].flatMap((row) =>
    [0, 1, 2]
      .filter((column) => row !== 1 || column !== 1)
      .map((column) => ({ ...at(row / 60, column / 60), earliestArrivalUnixS: 0, spareS: 0 })),
  );
  expect(outlineOf([{ cellNm: 1, cells }]).geometry.coordinates[0]).toHaveLength(2);
  expect(outlineOf([]).geometry.coordinates).toEqual([]);
});

test('names the lines of the grid', () => {
  const labels = (box: Parameters<typeof gridLines>[0]) =>
    gridLines(box).map(({ properties }) => properties.label);
  expect(labels({ southDeg: 41.4, northDeg: 46.2, westDeg: -88.5, eastDeg: -86.5 })).toEqual([
    '42 N',
    '43 N',
    '44 N',
    '45 N',
    '46 N',
    '88 W',
    '87 W',
  ]);
  expect(labels({ southDeg: -0.6, northDeg: 0.6, westDeg: 179.6, eastDeg: 180.6 })).toEqual([
    '0 30 S',
    '0 15 S',
    '0 N',
    '0 15 N',
    '0 30 N',
    '179 45 E',
    '180',
    '179 45 W',
    '179 30 W',
  ]);
});

test('writes the names of the grid next to the corner of the chart', () => {
  const lines = gridLines({ southDeg: 41.2, westDeg: -71.8, northDeg: 42.3, eastDeg: -70.9 });
  const names = gridNames(lines, { latDeg: 41.3, lonDeg: -71.7 });
  expect(names).toHaveLength(lines.length);
  const find = (label: string) => names.find(({ properties }) => properties.label === label);
  expect(find('42 N')).toMatchObject({
    properties: { turnDeg: 0 },
    geometry: { coordinates: [-71.7, 42] },
  });
  expect(find('71 W')).toMatchObject({
    properties: { turnDeg: -90 },
    geometry: { coordinates: [-71, 41.3] },
  });
});
