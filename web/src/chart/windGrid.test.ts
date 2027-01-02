import { expect, test } from 'vitest';
import { HOUR_S, makeWind } from '../planning/testFiles/testWorld';
import {
  fileVariable,
  packWindFile,
  toFileInteger,
  type RectangularGrid,
} from '../weather/windFile';
import { makeWindGrid } from './makeWindGrid';
import { westWind } from './testGrid';
import { holdsAll, positionIn, strongestWindIn, windAt } from './windGrid';

const RUN = Date.parse('2026-03-20T00:00Z') / 1000;
const BOX = { southDeg: -2, westDeg: -3, northDeg: 2, eastDeg: 5 };
const SPAN = { fromUnixS: RUN + 1.5 * HOUR_S, untilUnixS: RUN + 9 * HOUR_S };

test('gives back the wind of the file, between its points and hours too', async () => {
  const file = await makeWind(RUN, ({ lonDeg, hour }) => ({
    speedKn: 10 + lonDeg + hour,
    fromDeg: 30,
  }));
  const grid = await makeWindGrid([file], BOX, SPAN);
  expect(grid.firstUnixS).toBe(RUN + HOUR_S);
  const wind = windAt(grid, { latDeg: 0.3, lonDeg: 2 }, RUN + 4.5 * HOUR_S);
  expect(wind?.speedKn).toBeCloseTo(16.5, 1);
  expect(wind?.fromDeg).toBeCloseTo(30, 0);
});

test('knows nothing outside its area and hours', async () => {
  const file = await makeWind(RUN, () => ({ speedKn: 10, fromDeg: 0 }));
  const grid = await makeWindGrid([file], BOX, SPAN);
  const middle = { latDeg: 0, lonDeg: 0 };
  expect(windAt(grid, middle, RUN + 5 * HOUR_S)).not.toBeNull();
  expect(windAt(grid, { latDeg: 3, lonDeg: 0 }, RUN + 5 * HOUR_S)).toBeNull();
  expect(windAt(grid, { latDeg: 0, lonDeg: -3.1 }, RUN + 5 * HOUR_S)).toBeNull();
  expect(windAt(grid, middle, RUN)).toBeNull();
  expect(windAt(grid, middle, RUN + 10 * HOUR_S)).toBeNull();
});

test('takes the best model first, and fades into the next one where its run ends', async () => {
  // The last hour of this run is at 6.
  const best = await makeWind(RUN - 5 * 24 * HOUR_S + 6 * HOUR_S, () => ({
    speedKn: 20,
    fromDeg: 0,
  }));
  const next = await makeWind(RUN - 3 * HOUR_S, () => ({ speedKn: 10, fromDeg: 180 }));
  const span = { fromUnixS: RUN - 3 * HOUR_S, untilUnixS: RUN + 9 * HOUR_S };
  const grid = await makeWindGrid([best, next], BOX, span);
  const at = (hour: number) => windAt(grid, { latDeg: 1, lonDeg: 1 }, RUN + hour * HOUR_S);
  expect(at(0)).toMatchObject({ fromDeg: 0 });
  expect(at(0)?.speedKn).toBeCloseTo(20, 1);
  expect(at(3)?.speedKn).toBeCloseTo(15, 1);
  expect(at(6)?.speedKn).toBeCloseTo(10, 1);
  expect(at(7)).toMatchObject({ fromDeg: 180 });
});

test('has the exact wind of a coarse file at its own points, and no plateaus between them', async () => {
  const speedKn = (lonDeg: number) => 10 + (lonDeg % 1 === 0 ? 0 : 8);
  const file = await makeWind(RUN, ({ lonDeg }) => ({ speedKn: speedKn(lonDeg), fromDeg: 90 }));
  const box = { southDeg: 0, westDeg: 0, northDeg: 2, eastDeg: 2 };
  const grid = await makeWindGrid([file], box, SPAN, { stepDeg: 0.125 });
  const along = [0, 0.125, 0.25, 0.375, 0.5].map(
    (lonDeg) => windAt(grid, { latDeg: 1, lonDeg }, RUN + 3 * HOUR_S)?.speedKn ?? NaN,
  );
  expect(along[0]).toBeCloseTo(10, 1);
  expect(along[2]).toBeCloseTo(14, 1);
  expect(along[4]).toBeCloseTo(18, 1);
  along.slice(1).forEach((knots, i) => {
    expect(knots).toBeGreaterThan((along[i] ?? NaN) + 1);
  });
});

test('turns wind that follows the grid of the model to true north', async () => {
  const file = await steadyWind(5, {
    kind: 'lambert',
    earth_radius_m: 6371229,
    tangent_lat_deg: 38.5,
    central_lon_deg: -97.5,
    first_lat_deg: 40,
    first_lon_deg: -75,
    step_m: 3000,
    model_rows: 60,
    model_columns: 60,
  });
  const box = { southDeg: 40.5, westDeg: -74.9, northDeg: 40.9, eastDeg: -74.6 };
  const grid = await makeWindGrid([file], box, SPAN);
  const wind = windAt(grid, { latDeg: 40.7, lonDeg: -74.7 }, RUN + 3 * HOUR_S);
  expect(wind?.speedKn).toBeCloseTo(9.72, 1);
  // 22.8 degrees east of the middle, times the sine of 38.5.
  expect(wind?.fromDeg).toBeCloseTo(14.2, 0);
});

test('fades over the 30 miles inside the edge of a model, however coarse the chart is', async () => {
  const small = { kind: 'lat_lon', lat_step_deg: 0.05, lon_step_deg: 0.05, wraps: false } as const;
  const large = { ...small, lat_step_deg: 0.25, lon_step_deg: 0.25 };
  const files = [
    // Its south edge is at 0 and its west edge far away.
    await steadyWind(10, {
      ...small,
      first_lat_deg: 0,
      first_lon_deg: -4,
      model_rows: 80,
      model_columns: 160,
    }),
    await steadyWind(5, {
      ...large,
      first_lat_deg: -5,
      first_lon_deg: -10,
      model_rows: 40,
      model_columns: 80,
    }),
  ];
  const box = { southDeg: -1, westDeg: -1, northDeg: 2, eastDeg: 1 };
  for (const stepDeg of [0.25, 0.125]) {
    const grid = await makeWindGrid(files, box, SPAN, { stepDeg });
    const shareAt = (milesInside: number) => {
      const place = { latDeg: milesInside / 60, lonDeg: 0 };
      const { speedKn = NaN } = windAt(grid, place, RUN + 3 * HOUR_S) ?? {};
      return (speedKn * (1852 / 3600) - 5) / 5;
    };
    expect(shareAt(-15)).toBeCloseTo(0, 1);
    expect(shareAt(15)).toBeCloseTo(0.5, 1);
    expect(shareAt(30)).toBeCloseTo(1, 1);
  }
});

/** From the north of the grid of the model, all the time. */
async function steadyWind(
  metersPerS: number,
  grid: RectangularGrid,
): Promise<Uint8Array<ArrayBuffer>> {
  const [rows, columns] = [grid.model_rows, grid.model_columns];
  const steady = (value: number) => new Int16Array(rows * columns * 2).fill(toFileInteger(value));
  const file = await packWindFile({
    model: 'HRRR',
    source: 'made up',
    runTimeUnixS: RUN,
    modelLastTimeUnixS: RUN + 12 * HOUR_S,
    validTimesUnixS: [RUN, RUN + 12 * HOUR_S],
    windAxes: 'grid',
    grid: { ...grid, crop: { first_row: 0, first_column: 0, rows, columns } },
    variables: [
      fileVariable('wind_u', 'm/s', steady(0)),
      fileVariable('wind_v', 'm/s', steady(-metersPerS)),
    ],
  });
  if (!file) throw new Error('There is no wind in this file.');
  return file;
}

test('crosses the date line', () => {
  const grid = westWind(
    [
      [10, 10, 10, 10],
      [10, 10, 10, 10],
    ],
    { westDeg: 179 },
  );
  expect(positionIn(grid, 0, 2).lonDeg).toBe(-179);
  const wind = windAt(grid, { latDeg: 0.5, lonDeg: -179.5 }, 0);
  expect(wind?.speedKn).toBeCloseTo(10);
  expect(wind?.fromDeg).toBeCloseTo(270);
  const box = { southDeg: 0, westDeg: 179.5, northDeg: 1, eastDeg: -178.5 };
  expect(holdsAll(grid, box)).toBe(true);
  expect(holdsAll(grid, { ...box, eastDeg: -177.5 })).toBe(false);
  expect(holdsAll(grid, { ...box, westDeg: 178 })).toBe(false);
});

test('finds the strongest wind of a day among some places', () => {
  const wind = westWind(
    [
      [10, 15, 90],
      [12, 20, 90],
      [80, 80, 90],
    ],
    { times: 3 },
  );
  const places = [0, 1].map((lonDeg) => ({ latDeg: 0, lonDeg }));
  const span = { fromUnixS: 0, untilUnixS: 1.5 * HOUR_S };
  expect(strongestWindIn(wind, places, span)).toEqual({
    speedKn: 20,
    fromDeg: 270,
    latDeg: 0,
    lonDeg: 1,
    unixS: HOUR_S,
  });
  expect(strongestWindIn(wind, [{ latDeg: 5, lonDeg: 0 }], span)).toBeNull();
});
