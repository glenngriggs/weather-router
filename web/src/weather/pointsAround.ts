/** Which points of a wind file are around a place. */

import type { Position } from '../position';
import { degreesEastOf, gaussianRow, placeOnGrid, pointsInRow } from './cropping';
import type { CroppedGrid } from './windFile';

/** Four rows with four points each. The place is between the second and the third of both. */
export interface PointsAround {
  /** Where each point is in the crop, row by row. -1 where the crop has none. */
  cells: number[];
  /** How far the place is on the way from the second point to the third, in each row. */
  shares: number[];
  /** The same between the rows. */
  rowShare: number;
}

const AROUND = [-1, 0, 1, 2];
/** Rounding must not put a place on a grid line next to it. */
const ROUNDING = 1e-6;

/** For many places of one file, because the rows are counted only once. */
export function finderOfPoints(grid: CroppedGrid): (place: Position) => PointsAround {
  if (grid.kind !== 'reduced_gaussian') {
    const { first_row, first_column, rows, columns } = grid.crop;
    const around = 'wraps' in grid && grid.wraps ? grid.model_columns : null;
    return (place) => {
      const { row, column } = placeOnGrid(grid, place);
      const [down, along] = [split(row - first_row), split(column - first_column)];
      const cells = AROUND.flatMap((r) =>
        AROUND.map((c) => cellIn(down.low + r, along.low + c, { rows, columns, around })),
      );
      return { cells, shares: AROUND.map(() => along.share), rowShare: down.share };
    };
  }
  const { first_row, row_crops } = grid;
  let cellsBefore = 0;
  const starts = row_crops.map(({ points }) => (cellsBefore += points) - points);
  return ({ latDeg, lonDeg }) => {
    const down = split(gaussianRow(grid, latDeg) - first_row);
    const inRows = AROUND.map((r) => {
      const [crop, start] = [row_crops[down.low + r], starts[down.low + r]];
      if (!crop || start === undefined) return { cells: AROUND.map(() => -1), share: 0 };
      const around = pointsInRow(grid, first_row + down.low + r);
      const column = (degreesEastOf(0, lonDeg) * around) / 360;
      const { low, share } = split(column - crop.first_point);
      const size = { rows: 1, columns: crop.points, around };
      const cells = AROUND.map((c) => cellIn(0, low + c, size));
      return { cells: cells.map((cell) => (cell < 0 ? cell : start + cell)), share };
    });
    return {
      cells: inRows.flatMap(({ cells }) => cells),
      shares: inRows.map(({ share }) => share),
      rowShare: down.share,
    };
  };
}

function split(at: number): { low: number; share: number } {
  const low = Math.floor(at + ROUNDING);
  return { low, share: Math.max(0, at - low) };
}

/** `around` is how many columns go around the earth, for a grid that does. */
function cellIn(
  row: number,
  column: number,
  { rows, columns, around }: { rows: number; columns: number; around: number | null },
): number {
  const inCrop = around === null ? column : ((column % around) + around) % around;
  const isInside = row >= 0 && row < rows && inCrop >= 0 && inCrop < columns;
  return isInside ? row * columns + inCrop : -1;
}
