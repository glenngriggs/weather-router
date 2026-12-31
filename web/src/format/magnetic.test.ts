import { expect, test } from 'vitest';
import { declinationDeg, magneticField } from './magnetic';
// Both files are unchanged from NOAA NCEI: the first comes with the coefficients, the second
// is table 1 of the technical report.
import coefficientValues from './testFiles/WMM2025_TestValues.txt?raw';
import reportValues from './testFiles/WMM2025_ReportTestValues.txt?raw';

const NEWPORT = { latDeg: 41.49, lonDeg: -71.33 };
const YEAR_2030 = Date.UTC(2030, 0) / 1000;

function rowsOf(file: string): number[][] {
  const lines = file.split('\n').filter((line) => line.trim() !== '' && !line.startsWith('#'));
  return lines.map((line) => line.trim().split(/\s+/).map(Number));
}

/** How many places after the point have to agree. */
interface Digits {
  field: number;
  change: number;
}

/** The columns are north, east, down, their changes per year and the declination. */
function check(row: number[], columns: number[], digits: Digits) {
  const [year = 0, heightKm = 0, latDeg = 0, lonDeg = 0] = row;
  const expected = columns.map((column) => row[column - 1] ?? NaN);
  const now = magneticField({ latDeg, lonDeg }, heightKm, year);
  const nextYear = magneticField({ latDeg, lonDeg }, heightKm, year + 1);
  const field = [now.northNt, now.eastNt, now.downNt];
  const change = [nextYear.northNt, nextYear.eastNt, nextYear.downNt].map(
    (value, i) => value - (field[i] ?? NaN),
  );
  // The north part differs from the first file by up to 0.0007 nT, far below what matters.
  const nearTo = (values: number[], places: number) =>
    values.map((value) => expect.closeTo(value, places) as number);
  expect(field).toEqual(nearTo(expected.slice(0, 3), digits.field));
  expect(change).toEqual(nearTo(expected.slice(3, 6), digits.change));
  const declination = (Math.atan2(now.eastNt, now.northNt) * 180) / Math.PI;
  expect(Math.abs(declination - (expected[6] ?? NaN))).toBeLessThanOrEqual(0.00501);
}

test('agrees with all 100 test values that come with the coefficients', () => {
  const rows = rowsOf(coefficientValues);
  expect(rows).toHaveLength(100);
  for (const row of rows) check(row, [8, 9, 10, 15, 16, 17, 5], { field: 2, change: 5 });
});

test('agrees with all 12 test values of the technical report', () => {
  const rows = rowsOf(reportValues);
  expect(rows).toHaveLength(12);
  for (const row of rows) check(row, [5, 6, 7, 13, 14, 15, 11], { field: 1, change: 1 });
});

test('takes the change over the years into account', () => {
  const inYear = (year: number) => declinationDeg(NEWPORT, Date.UTC(year, 0) / 1000);
  // About 14 degrees west, and a little less every year.
  expect(inYear(2027)).toBeCloseTo(-13.7, 0);
  expect(inYear(2029) - inYear(2025)).toBeGreaterThan(0.05);
});

test('counts north at a pole along the meridian that was asked for', () => {
  for (const poleDeg of [90, -90]) {
    for (const lonDeg of [0, 100]) {
      const atPole = declinationDeg({ latDeg: poleDeg, lonDeg }, YEAR_2030 - 1);
      const nextToIt = declinationDeg({ latDeg: poleDeg * 0.999999, lonDeg }, YEAR_2030 - 1);
      expect(atPole).toBeCloseTo(nextToIt, 1);
    }
  }
});

test('gives no answer before the first year of the model', () => {
  const YEAR_2025 = Date.UTC(2025, 0) / 1000;
  expect(() => declinationDeg(NEWPORT, YEAR_2025)).not.toThrow();
  expect(() => declinationDeg(NEWPORT, YEAR_2025 - 1)).toThrow('only good from 2025 to 2029');
});

test('gives no answer after the last year of the model', () => {
  expect(() => declinationDeg(NEWPORT, YEAR_2030 - 1)).not.toThrow();
  expect(() => declinationDeg(NEWPORT, YEAR_2030)).toThrow('only good from 2025 to 2029');
});
