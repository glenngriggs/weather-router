import { expect, test } from 'vitest';
import { sampleField, type Field } from './smoothCurve';

function fieldOf(rows: number[][]): Field {
  return {
    rows: rows.length,
    columns: rows[0]?.length ?? 0,
    at: (row, column) => rows[row]?.[column] ?? NaN,
  };
}

/** Numbers without a pattern, and the same ones in every run. */
function madeUp(rows: number, columns: number): number[][] {
  return Array.from({ length: rows }, (_, r) =>
    Array.from({ length: columns }, (_, c) => 10 + ((r * 7919 + c * 104729) % 31)),
  );
}

const FINE = Array.from({ length: 41 }, (_, i) => i / 10);

test('has the exact value at every point of the grid', () => {
  const values = madeUp(5, 5);
  const whole = [0, 1, 2, 3, 4];
  expect([...sampleField(fieldOf(values), whole, whole)]).toEqual(values.flat());
});

test('never goes above or below the four points around a place', () => {
  const values = madeUp(5, 5);
  const fine = sampleField(fieldOf(values), FINE, FINE);
  FINE.forEach((row, r) => {
    FINE.forEach((column, c) => {
      const around = [Math.floor(row), Math.ceil(row)].flatMap((y) =>
        [Math.floor(column), Math.ceil(column)].map((x) => values[y]?.[x] ?? NaN),
      );
      const value = fine[r * FINE.length + c] ?? NaN;
      expect(value).toBeGreaterThanOrEqual(Math.min(...around) - 1e-9);
      expect(value).toBeLessThanOrEqual(Math.max(...around) + 1e-9);
    });
  });
});

test('has no corner at a point, unlike straight lines between them', () => {
  const field = fieldOf([[0, 1, 4, 9, 16]]);
  const near = 0.001;
  const [before = 0, at = 0, after = 0] = sampleField(field, [0], [2 - near, 2, 2 + near]);
  const [slopeBefore, slopeAfter] = [(at - before) / near, (after - at) / near];
  expect(Math.abs(slopeAfter - slopeBefore)).toBeLessThan(0.02);
});

test('knows nothing outside the grid and next to a point without a value', () => {
  const field = fieldOf([
    [1, 2, NaN],
    [1, 2, NaN],
  ]);
  const at = (row: number, column: number) => sampleField(field, [row], [column])[0];
  expect(at(0.5, 0.5)).toBeCloseTo(1.5);
  // Rounding can put a place on the last point a hair past it.
  expect(at(1 + 1e-9, 1)).toBe(2);
  for (const [row, column] of [
    [0.5, 1.1],
    [0, 2],
    [-0.1, 0],
    [1.1, 0],
    [0, 2.5],
  ] as const)
    expect(at(row, column)).toBeNaN();
});
