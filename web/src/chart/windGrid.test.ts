import { expect, test } from 'vitest';
import { HOUR_S, makeWind } from '../planning/testFiles/testWorld';
import { fileVariable, packWindFile, toFileInteger } from '../weather/windFile';
import { makeWindGrid, positionIn, strongestWindIn, windAt } from './windGrid';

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
  // The nearest point of the file can be a quarter of a degree away.
  expect(Math.abs((wind?.speedKn ?? 0) - 16.5)).toBeLessThan(0.3);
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

test('takes the best model first and the next one where it ends', async () => {
  const best = await makeWind(RUN - 5 * 24 * HOUR_S + 6 * HOUR_S, () => ({
    speedKn: 20,
    fromDeg: 0,
  }));
  const next = await makeWind(RUN, () => ({ speedKn: 10, fromDeg: 180 }));
  const grid = await makeWindGrid([best, next], BOX, SPAN);
  const place = { latDeg: 1, lonDeg: 1 };
  expect(windAt(grid, place, RUN + 6 * HOUR_S)?.speedKn).toBeCloseTo(20, 0);
  expect(windAt(grid, place, RUN + 7 * HOUR_S)).toMatchObject({ fromDeg: 180 });
});

test('turns wind that follows the grid of the model to true north', async () => {
  const [rows, columns] = [60, 60];
  const steady = (value: number) => new Int16Array(rows * columns * 2).fill(toFileInteger(value));
  const file = await packWindFile({
    model: 'HRRR',
    source: 'made up',
    runTimeUnixS: RUN,
    modelLastTimeUnixS: RUN + 12 * HOUR_S,
    validTimesUnixS: [RUN, RUN + 12 * HOUR_S],
    windAxes: 'grid',
    grid: {
      kind: 'lambert',
      earth_radius_m: 6371229,
      tangent_lat_deg: 38.5,
      central_lon_deg: -97.5,
      first_lat_deg: 40,
      first_lon_deg: -75,
      step_m: 3000,
      model_rows: rows,
      model_columns: columns,
      crop: { first_row: 0, first_column: 0, rows, columns },
    },
    // From the north of the grid.
    variables: [
      fileVariable('wind_u', 'm/s', steady(0)),
      fileVariable('wind_v', 'm/s', steady(-5)),
    ],
  });
  const box = { southDeg: 40.5, westDeg: -74.9, northDeg: 40.9, eastDeg: -74.6 };
  const grid = await makeWindGrid(file ? [file] : [], box, SPAN);
  const wind = windAt(grid, { latDeg: 40.7, lonDeg: -74.7 }, RUN + 3 * HOUR_S);
  expect(wind?.speedKn).toBeCloseTo(9.72, 1);
  // 22.8 degrees east of the middle, times the sine of 38.5.
  expect(wind?.fromDeg).toBeCloseTo(14.2, 0);
});

test('crosses the date line', () => {
  const grid = { southDeg: 0, westDeg: 179, latStepDeg: 1, lonStepDeg: 1, rows: 2, columns: 4 };
  const flat = new Array<number>(8).fill(100);
  const wind = { ...grid, firstUnixS: 0, hours: 1, toEast: flat, toNorth: flat };
  expect(positionIn(wind, 0, 2).lonDeg).toBe(-179);
  expect(windAt(wind, { latDeg: 0.5, lonDeg: -179.5 }, 0)?.fromDeg).toBe(225);
});

test('finds the strongest wind of a day among some places', () => {
  const grid = { southDeg: 0, westDeg: 0, latStepDeg: 1, lonStepDeg: 1, rows: 1, columns: 3 };
  const toEast = [100, 150, 900, 120, 200, 900, 800, 800, 900];
  const wind = { ...grid, firstUnixS: 0, hours: 3, toEast, toNorth: new Array<number>(9).fill(0) };
  const places = [0, 1].map((lonDeg) => ({ latDeg: 0, lonDeg }));
  const span = { fromUnixS: 0, untilUnixS: 1.5 * HOUR_S };
  expect(strongestWindIn(wind, places, span)).toMatchObject({
    speedKn: 20,
    fromDeg: 270,
    lonDeg: 1,
    unixS: HOUR_S,
  });
  expect(strongestWindIn(wind, [{ latDeg: 5, lonDeg: 0 }], span)).toBeNull();
});
