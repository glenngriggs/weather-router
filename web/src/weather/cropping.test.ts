import { describe, expect, it } from 'vitest';
import {
  cropGrid,
  holdsBox,
  insideEdgeNm,
  listArrayPieces,
  nearestPoint,
  placeOfNode,
  storedShape,
  type LatLonBox,
} from './cropping';
import { AIFS, ECMWF, HRRR, RRFS, RRFS_13_KM, type OpenMeteoModel } from './openMeteoModels';
import type { Crop, LambertGrid, LatLonGrid, RowCrop } from './windFile';

const LAKE_MICHIGAN = { southDeg: 41.4, westDeg: -88.3, northDeg: 46.3, eastDeg: -84.4 };
const FIJI = { southDeg: -20, westDeg: 175, northDeg: -14, eastDeg: -175 };
const GREENWICH = { southDeg: 50, westDeg: -1, northDeg: 51, eastDeg: 1 };
const MARGIN = 1;

function cropOf(model: OpenMeteoModel, box: LatLonBox): Crop {
  const grid = cropGrid(model, box);
  if (grid.kind === 'reduced_gaussian') throw new Error('unexpected grid');
  return grid.crop;
}

function rowsOf(box: LatLonBox): { firstRow: number; rows: RowCrop[] } {
  const grid = cropGrid(ECMWF, box);
  if (grid.kind !== 'reduced_gaussian') throw new Error('unexpected grid');
  return { firstRow: grid.first_row, rows: grid.row_crops };
}

function boxAround(latDeg: number, lonDeg: number): LatLonBox {
  const halfSizeDeg = 0.001;
  return {
    southDeg: latDeg - halfSizeDeg,
    westDeg: lonDeg - halfSizeDeg,
    northDeg: latDeg + halfSizeDeg,
    eastDeg: lonDeg + halfSizeDeg,
  };
}

describe('plain grid', () => {
  it('takes the rows and columns around the box, with a margin', () => {
    expect(cropOf(AIFS, { southDeg: 40, westDeg: -90, northDeg: 45, eastDeg: -85 })).toEqual({
      first_row: 130 * 4 - MARGIN,
      first_column: 90 * 4 - MARGIN,
      rows: 5 * 4 + 1 + 2 * MARGIN,
      columns: 5 * 4 + 1 + 2 * MARGIN,
    });
  });

  it('runs past the last column across the date line', () => {
    const crop = cropOf(AIFS, FIJI);
    expect(crop.first_column).toBe(355 * 4 - MARGIN);
    expect(crop.columns).toBe(10 * 4 + 1 + 2 * MARGIN);

    const [west, east] = listArrayPieces(cropGrid(AIFS, FIJI));
    const row = 70 * 4 - MARGIN;
    expect(west).toEqual({ row, firstColumn: 1419, columns: 21, firstCell: 0 });
    expect(east).toEqual({ row, firstColumn: 0, columns: 22, firstCell: 21 });
  });

  it('starts before column 0 when the box starts at the first longitude', () => {
    const box = { southDeg: 0, westDeg: -180, northDeg: 1, eastDeg: -179 };
    expect(cropOf(AIFS, box)).toMatchObject({ first_column: 1439, columns: 5 + 2 * MARGIN });
  });

  it('takes every column once for the whole circle and stops at the poles', () => {
    const world = { southDeg: -90, westDeg: -180, northDeg: 90, eastDeg: 180 };
    const all = { first_row: 0, first_column: 0, rows: 721, columns: 1440 };
    expect(cropOf(AIFS, world)).toEqual(all);
  });

  it('accepts longitudes from 0 to 360', () => {
    const east = { ...LAKE_MICHIGAN, westDeg: 360 - 88.3, eastDeg: 360 - 84.4 };
    expect(cropOf(AIFS, east)).toEqual(cropOf(AIFS, LAKE_MICHIGAN));
  });
});

interface GridPoint {
  row: number;
  column: number;
  latDeg: number;
  lonDeg: number;
}

const inRadians = (deg: number) => (deg * Math.PI) / 180;
const inDegrees = (rad: number) => (rad * 180) / Math.PI;

/** Where a point of the RRFS 13 km grid is on earth. The opposite of the math in cropping.ts. */
function rrfs13Point(row: number, column: number): GridPoint {
  const lat = inRadians(-36.9303 + 0.1083 * row);
  const lon = inRadians(-61 + 0.1083 * column);
  const tilt = inRadians(55);
  const [x, y, z] = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
  const latDeg = inDegrees(Math.asin(x * Math.sin(tilt) + z * Math.cos(tilt)));
  const lonDeg = inDegrees(Math.atan2(y, x * Math.cos(tilt) - z * Math.sin(tilt))) - 113;
  return { row, column, latDeg, lonDeg };
}

/** Where a point of the HRRR grid is on earth. The opposite of the math in cropping.ts. */
function hrrrPoint(row: number, column: number): GridPoint {
  const cone = Math.sin(inRadians(38.5));
  const halfAngle = (latDeg: number) => Math.tan(inRadians(45 + latDeg / 2));
  const scaleM = (6371229 * Math.cos(inRadians(38.5)) * halfAngle(38.5) ** cone) / cone;
  const firstDistanceM = scaleM / halfAngle(21.138123) ** cone;
  const firstTurn = cone * inRadians(-122.719528 + 97.5);
  const eastM = firstDistanceM * Math.sin(firstTurn) + 3000 * column;
  const southM = firstDistanceM * Math.cos(firstTurn) - 3000 * row;
  const tangent = (scaleM / Math.hypot(eastM, southM)) ** (1 / cone);
  const latDeg = 2 * inDegrees(Math.atan(tangent)) - 90;
  return { row, column, latDeg, lonDeg: inDegrees(Math.atan2(eastM, southM)) / cone - 97.5 };
}

function everyTwentiethPoint(model: OpenMeteoModel, pointAt: typeof hrrrPoint): GridPoint[] {
  const [rows, columns] = storedShape(model.grid);
  const points: GridPoint[] = [];
  for (let row = 0; row < rows; row += 20) {
    for (let column = 0; column < columns; column += 20) points.push(pointAt(row, column));
  }
  return points;
}

function isInside(box: LatLonBox, { latDeg, lonDeg }: GridPoint): boolean {
  const eastOfWestEdge = (angleDeg: number) => (((angleDeg - box.westDeg) % 360) + 360) % 360;
  const width = eastOfWestEdge(box.eastDeg);
  return latDeg > box.southDeg && latDeg < box.northDeg && eastOfWestEdge(lonDeg) < width;
}

/** The same boxes on every run, from 1 degree up to nearly the whole earth. */
function randomBoxes(count: number): LatLonBox[] {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: count }, () => {
    const heightDeg = 1 + 178 * random();
    const southDeg = -90 + (180 - heightDeg) * random();
    const westDeg = -180 + 360 * random();
    const eastDeg = ((westDeg + 1 + 358 * random() + 180) % 360) - 180;
    return { southDeg, westDeg, northDeg: southDeg + heightDeg, eastDeg };
  });
}

describe('bent grids', () => {
  // The known points come from ecCodes, read from NOAA's own files of 2026-12-30.
  const known = [
    {
      model: HRRR,
      pointAt: hrrrPoint,
      row: 650,
      column: 1100,
      latDeg: 41.547111,
      lonDeg: -90.263541,
      margin: 1,
    },
    {
      model: RRFS_13_KM,
      pointAt: rrfs13Point,
      row: 400,
      column: 800,
      latDeg: 52.914504,
      lonDeg: -67.509104,
      margin: 6,
    },
  ];

  it.each(known)('finds a known point of $model.name', (point) => {
    const { model, row, column, latDeg, lonDeg, margin } = point;
    expect(cropOf(model, boxAround(latDeg, lonDeg))).toEqual({
      first_row: row - 1 - margin,
      first_column: column - 1 - margin,
      rows: 3 + 2 * margin,
      columns: 3 + 2 * margin,
    });
  });

  it.each(known)('never leaves out a point of $model.name, or refuses', (point) => {
    const { model, pointAt, row, column, latDeg, lonDeg } = point;
    expect(pointAt(row, column).latDeg).toBeCloseTo(latDeg, 5);
    expect(pointAt(row, column).lonDeg).toBeCloseTo(lonDeg, 5);

    const points = everyTwentiethPoint(model, pointAt);
    let cropped = 0;
    let leftOut = 0;
    for (const box of randomBoxes(3000)) {
      const inside = points.filter((candidate) => isInside(box, candidate));
      let crop: Crop;
      try {
        crop = cropOf(model, box);
      } catch (error) {
        if (String(error).includes('outside')) leftOut += inside.length;
        continue;
      }
      cropped++;
      leftOut += inside.filter(
        (candidate) =>
          candidate.row < crop.first_row ||
          candidate.row >= crop.first_row + crop.rows ||
          candidate.column < crop.first_column ||
          candidate.column >= crop.first_column + crop.columns,
      ).length;
    }
    expect(cropped).toBeGreaterThan(300);
    expect(leftOut).toBe(0);
  });

  it('refuses a box with a pole of the turned grid, and one that is too wide', () => {
    const cannotBeCut = 'The RRFS 13 km grid cannot be cut to this area.';
    const southPacific = { southDeg: -57, westDeg: -125, northDeg: 38, eastDeg: -60 };
    expect(() => cropGrid(RRFS_13_KM, southPacific)).toThrow(cannotBeCut);
    const world = { southDeg: -30, westDeg: -100, northDeg: 30, eastDeg: 90 };
    expect(() => cropGrid(RRFS_13_KM, world)).toThrow(cannotBeCut);
  });

  it.each([
    { name: 'Canaries to Antigua', southDeg: 10, westDeg: -63, northDeg: 30, eastDeg: -13 },
    { name: 'Europe to the Caribbean', southDeg: 5, westDeg: -80, northDeg: 60, eastDeg: 10 },
    { name: 'Tahiti to Los Angeles', southDeg: -20, westDeg: -155, northDeg: 35, eastDeg: -117 },
  ])('accepts an ocean: $name', (box) => {
    expect(cropOf(RRFS_13_KM, box).rows).toBeGreaterThan(2);
  });

  it('accepts a box that reaches the south pole', () => {
    const { first_row, first_column } = cropOf(HRRR, { ...LAKE_MICHIGAN, southDeg: -90 });
    expect([first_row, first_column].every(Number.isInteger)).toBe(true);
  });

  it('stops at the edge of the model', () => {
    // The last point of the HRRR grid, in its north east corner.
    const { first_row, first_column, rows, columns } = cropOf(
      HRRR,
      boxAround(47.842195, -60.917193),
    );
    expect([first_row + rows, first_column + columns]).toEqual([1059, 1799]);
  });

  it.each([HRRR, RRFS_13_KM])('refuses an area outside $name', (model) => {
    expect(() => cropGrid(model, FIJI)).toThrow(`This area is outside the ${model.name} model.`);
  });
});

describe('reduced Gaussian grid', () => {
  const longitudeOf = (row: number, point: number) => (point * 360) / (20 + 4 * row);

  it('has the number of points of the ECMWF file', () => {
    expect(storedShape(ECMWF.grid)).toEqual([1, 6_599_680]);
  });

  it('gives each row its own points around the box', () => {
    const { firstRow, rows } = rowsOf(LAKE_MICHIGAN);
    rows.forEach(({ first_point, points }, i) => {
      const step = longitudeOf(firstRow + i, 1);
      const west = longitudeOf(firstRow + i, first_point);
      const east = longitudeOf(firstRow + i, first_point + points - 1);
      expect(271.7 - west).toBeGreaterThanOrEqual(MARGIN * step);
      expect(271.7 - west).toBeLessThan((MARGIN + 1) * step);
      expect(east - 275.6).toBeGreaterThanOrEqual(MARGIN * step - 1e-9);
      expect(east - 275.6).toBeLessThan((MARGIN + 1) * step);
    });
  });

  it('goes on at the first point across longitude 0', () => {
    const grid = cropGrid(ECMWF, GREENWICH);
    const { firstRow, rows } = rowsOf(GREENWICH);
    const pointsInFirstRow = 20 + 4 * firstRow;
    const first = rows[0] ?? { first_point: 0, points: 0 };
    expect(first.first_point).toBeGreaterThan(pointsInFirstRow - 10);

    const rowStart = 2 * firstRow ** 2 + 18 * firstRow;
    const [west, east] = listArrayPieces(grid);
    const westPoints = pointsInFirstRow - first.first_point;
    expect(west).toMatchObject({ firstColumn: rowStart + first.first_point, columns: westPoints });
    expect(east).toMatchObject({
      firstColumn: rowStart,
      columns: first.points - westPoints,
      firstCell: westPoints,
    });
  });

  it('stays in one piece across the date line and finds southern rows', () => {
    const { firstRow, rows } = rowsOf(FIJI);
    expect(listArrayPieces(cropGrid(ECMWF, FIJI))).toHaveLength(rows.length);
    expect(firstRow).toBeGreaterThan(1280);
  });
});

it('refuses an area that is upside down or empty', () => {
  const upsideDown = { southDeg: 46, westDeg: -88, northDeg: 41, eastDeg: -84 };
  expect(() => cropGrid(AIFS, upsideDown)).toThrow('not a valid area');
  expect(() => cropGrid(AIFS, { ...LAKE_MICHIGAN, eastDeg: -88.3 })).toThrow('not a valid area');
});

it('finds the place of a point of HRRR, and how far it is inside the model', () => {
  const grid = HRRR.grid as LambertGrid;
  // From node_places in weather/src/weather_router_wind/measured.py.
  const offMilwaukee = placeOfNode(grid, 715, 1190);
  expect(offMilwaukee.latDeg).toBeCloseTo(43.05265779, 6);
  expect(offMilwaukee.lonDeg).toBeCloseTo(-86.77294064, 6);
  expect(nearestPoint(grid, offMilwaukee)).toEqual({ row: 715, column: 1190 });
  expect(insideEdgeNm(grid, placeOfNode(grid, 565, 20))).toBeCloseTo((20 * 3000) / 1852, 3);
  expect(insideEdgeNm(grid, { latDeg: 36.5, lonDeg: -140 })).toBeLessThan(0);
});

it('counts the miles to the edge on a grid of degrees too, if it has one', () => {
  const grid: LatLonGrid = {
    kind: 'lat_lon',
    first_lat_deg: 50,
    lat_step_deg: 0.25,
    first_lon_deg: 0,
    lon_step_deg: 0.25,
    model_rows: 81,
    model_columns: 41,
    wraps: false,
  };
  expect(insideEdgeNm(grid, { latDeg: 51, lonDeg: 5 })).toBeCloseTo(60);
  expect(insideEdgeNm(grid, { latDeg: 60, lonDeg: 1 })).toBeCloseTo(30);
  expect(insideEdgeNm({ ...grid, wraps: true }, { latDeg: 60, lonDeg: 1 })).toBe(Infinity);
});

it('knows whether a regional model reaches around the whole area', () => {
  const newportToBermuda = { southDeg: 31, westDeg: -74, northDeg: 43, eastDeg: -62 };
  expect(holdsBox(RRFS, LAKE_MICHIGAN)).toBe(true);
  expect(holdsBox(RRFS, newportToBermuda)).toBe(false);
  expect(holdsBox(RRFS_13_KM, newportToBermuda)).toBe(true);
  expect(holdsBox(ECMWF, FIJI)).toBe(true);
});
