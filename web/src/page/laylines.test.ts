import { expect, test } from 'vitest';
import { bestAngles, laylinesTo, speedAt, type SpeedTable } from './laylines';
import { trackPoint } from './testTrack';

const TABLE: SpeedTable = {
  speeds: [
    { wind_kn: 10, angles_deg: [45, 60, 90, 135, 180], speeds_kn: [6, 7, 9, 8, 2] },
    { wind_kn: 20, angles_deg: [60, 90, 150, 180], speeds_kn: [8, 11, 10, 8] },
  ],
};
const MARK = { latDeg: 0, lonDeg: 0 };
const SOUTH = { latDeg: -1, lonDeg: 0 };
const WEST = { latDeg: 0, lonDeg: -1 };
const north = trackPoint({ windKn: 10, windFromDeg: 0 });

test('reads the table between its points', () => {
  expect(speedAt(TABLE, 10, 75)).toBeCloseTo(8);
  expect(speedAt(TABLE, 15, 90)).toBeCloseTo(10);
  expect(speedAt(TABLE, 5, 90)).toBeCloseTo(4.5);
  expect(speedAt(TABLE, 40, 90)).toBe(11);
  expect(speedAt(TABLE, 10, 30)).toBe(0);
});

test('takes the angles that make the most good', () => {
  expect(bestAngles(TABLE, 10)).toEqual({ upwindDeg: 45, downwindDeg: 135 });
  expect(bestAngles(TABLE, 20)).toEqual({ upwindDeg: 60, downwindDeg: 150 });
});

test('draws both lines south of a mark that lies into the wind', () => {
  const lines = laylinesTo(MARK, SOUTH, north, TABLE);
  expect(lines).toHaveLength(2);
  for (const [[outside, end], side] of lines.map((line, i) => [line, i === 0 ? 1 : -1] as const)) {
    expect(end).toBe(MARK);
    // 45 degrees off the wind, 10 miles long.
    expect(outside.latDeg * 60).toBeCloseTo(-7.07, 1);
    expect(outside.lonDeg * 60).toBeCloseTo(side * 7.07, 1);
  }
});

test('draws them north of a mark that lies downwind, and none on a reach', () => {
  const lines = laylinesTo(MARK, { latDeg: 0.1, lonDeg: 0 }, north, TABLE);
  // 40 percent of a leg of 6 miles.
  expect(lines.map(([outside]) => (outside.latDeg * 60).toFixed(2))).toEqual(['1.70', '1.70']);
  expect(laylinesTo(MARK, WEST, north, TABLE)).toEqual([]);
});

test('moves the lines with the current', () => {
  const current = { speedKn: 2, toDeg: 90 };
  const [port, starboard] = laylinesTo(MARK, SOUTH, { ...north, current }, TABLE);
  expect(port?.[0].lonDeg).toBeCloseTo((10 / 60) * ((6 * Math.SQRT1_2 - 2) / 4.8), 2);
  expect(starboard?.[0].lonDeg).toBeLessThan(-8 / 60);
});
