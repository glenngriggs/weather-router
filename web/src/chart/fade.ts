/** Where one wind fades into the next, so that the chart has no straight line between them. */

import { toRadians } from '../position';
import type { Field } from './smoothCurve';

/** As in the engine (best_wind.rs). */
export const FADE_NM = 30;
const NM_PER_DEGREE = 60;

interface Spacing {
  southDeg: number;
  latStepDeg: number;
  lonStepDeg: number;
}

/**
 * For each point, row by row: 1 well inside of what is known, falling to 0 at the last known points.
 * With `isOutsideKnown`, the edge of the grid itself does not count as an end.
 */
export function shareInside(
  { rows, columns, at, southDeg, latStepDeg, lonStepDeg }: Field & Spacing,
  { isOutsideKnown }: { isOutsideKnown: boolean },
): Float32Array {
  const milesIn = new Float32Array(rows * columns).fill(Infinity);
  const endNextTo = (row: number, column: number) => {
    for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++) {
      for (let c = Math.max(0, column - 1); c <= Math.min(columns - 1, column + 1); c++)
        milesIn[r * columns + c] = 0;
    }
  };
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (Number.isNaN(at(row, column))) endNextTo(row, column);
      const isBorder = row === 0 || row === rows - 1 || column === 0 || column === columns - 1;
      if (isBorder && !isOutsideKnown) milesIn[row * columns + column] = 0;
    }
  }
  if (milesIn.includes(0)) {
    const upNm = latStepDeg * NM_PER_DEGREE;
    const middleDeg = southDeg + (rows * latStepDeg) / 2;
    const rightNm = lonStepDeg * NM_PER_DEGREE * Math.cos(toRadians(middleDeg));
    spread(milesIn, { rows, columns, upNm, rightNm });
  }
  return milesIn.map((nm) => Math.min(1, nm / FADE_NM));
}

/** Passes the miles from point to point, once forward and once back. That is a few percent long. */
function spread(
  milesIn: Float32Array,
  {
    rows,
    columns,
    upNm,
    rightNm,
  }: { rows: number; columns: number; upNm: number; rightNm: number },
): void {
  const acrossNm = Math.hypot(upNm, rightNm);
  const pass = (row: number, column: number, side: number) => {
    const point = row * columns + column;
    const from = (up: number, right: number, nm: number) => {
      const [r, c] = [row + up, column + right];
      if (r < 0 || r >= rows || c < 0 || c >= columns) return Infinity;
      return (milesIn[r * columns + c] ?? Infinity) + nm;
    };
    milesIn[point] = Math.min(
      milesIn[point] ?? Infinity,
      from(0, side, rightNm),
      from(side, -1, acrossNm),
      from(side, 0, upNm),
      from(side, 1, acrossNm),
    );
  };
  for (let i = 0; i < rows * columns; i++) pass(Math.floor(i / columns), i % columns, -1);
  for (let i = rows * columns - 1; i >= 0; i--) pass(Math.floor(i / columns), i % columns, 1);
}
