import { expect, test } from 'vitest';
import { shareInside } from './fade';
import { westWind } from './testGrid';
import { windMapOf } from './windMap';

const flat = (rows: number, columns: number, speedKn: number) =>
  Array.from({ length: rows }, () => new Array<number>(columns).fill(speedKn));
/** 2 by 2 degrees, in the middle of 8 by 8. */
const near = westWind(flat(21, 21, 20), {
  southDeg: 3,
  westDeg: 3,
  latStepDeg: 0.1,
  lonStepDeg: 0.1,
});
const far = westWind(flat(9, 9, 10));

test('has the fine wind inside, the coarse one outside, and no edge between them', () => {
  const map = windMapOf({ near, far }, 0);
  const at = (lonDeg: number) => map.at({ latDeg: 4, lonDeg })?.speedKn ?? NaN;
  expect(at(4)).toBe(20);
  expect(at(1)).toBe(10);
  expect(at(3)).toBeCloseTo(10, 1);
  expect(at(3.25)).toBeCloseTo(15, 0);
  for (let lonDeg = 2.5; lonDeg < 4; lonDeg += 0.05)
    expect(Math.abs(at(lonDeg + 0.05) - at(lonDeg))).toBeLessThan(1.5);
  expect(map.at({ latDeg: 9, lonDeg: 4 })).toBeNull();
});

test('shows the same wind in the shading and at a barb', () => {
  const map = windMapOf({ near, far }, 0);
  const raster = {
    southDeg: 2.5,
    westDeg: 362.5,
    latStepDeg: 0.07,
    lonStepDeg: 0.07,
    rows: 20,
    columns: 20,
  };
  const speeds = map.speedsOn(raster);
  speeds.forEach((speedKn, i) => {
    const latDeg = 2.5 + Math.floor(i / 20) * 0.07;
    const lonDeg = 2.5 + (i % 20) * 0.07;
    expect(map.at({ latDeg, lonDeg })?.speedKn).toBeCloseTo(speedKn, 6);
  });
});

test('keeps the fine wind up to its end while there is nothing else', () => {
  const map = windMapOf({ near, far: null }, 0);
  expect(map.at({ latDeg: 3, lonDeg: 3 })?.speedKn).toBe(20);
  expect(map.at({ latDeg: 2.9, lonDeg: 3 })).toBeNull();
});

test('goes from nothing at the end of a model to all of it 30 miles inside', () => {
  const row = [null, ...new Array<number>(9).fill(10)];
  const grid = westWind([row, row, row], { latStepDeg: 0.2, lonStepDeg: 0.2 });
  const field = { ...grid, at: (_: number, column: number) => (column === 0 ? NaN : 10) };
  const shares = [...shareInside(field, { isOutsideKnown: true })].slice(10, 20);
  const expected = [0, 0, 0.4, 0.8, 1, 1, 1, 1, 1, 1];
  shares.forEach((share, i) => {
    expect(share).toBeCloseTo(expected[i] ?? NaN, 2);
  });
  expect(shareInside(field, { isOutsideKnown: false })[19]).toBe(0);
});
