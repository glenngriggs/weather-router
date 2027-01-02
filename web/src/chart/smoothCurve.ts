/** Values between the points of a grid, on a curve that never goes above or below its neighbors. */

/** What is known at whole rows and columns. Not a number where nothing is, and outside. */
export interface Field {
  rows: number;
  columns: number;
  at: (row: number, column: number) => number;
}

/** Rounding must not put a place on a grid line next to it. */
const ROUNDING = 1e-6;
const OUTSIDE = -9;

/**
 * The value between two points that are one apart, with the points before and after them. It is the
 * curve of Fritsch and Butland that the engine has for boat speeds (interpolation.rs).
 */
export function curveBetween(
  before: number,
  from: number,
  to: number,
  after: number,
  share: number,
): number {
  if (share === 0) return from;
  const chord = to - from;
  const start = slopeAt(from - before, chord);
  const end = slopeAt(after - to, chord);
  const bend = 3 * chord - 2 * start - end;
  return from + share * (start + share * (bend + share * (start + end - 2 * chord)));
}

/** At a point between two lines. Flat at a highest or lowest point, so that nothing overshoots. */
function slopeAt(other: number, chord: number): number {
  if (Number.isNaN(other)) return chord;
  return other * chord <= 0 ? 0 : (2 * other * chord) / (other + chord);
}

/** The field at one place. The row and the column need not be whole. */
export function sampleAt(field: Field, row: number, column: number): number {
  const [down, along] = [stepOf(row, field.rows), stepOf(column, field.columns)];
  const inRow = (r: number) => alongRow(field, r, along);
  const { low, share } = down;
  return curveBetween(inRow(low - 1), inRow(low), inRow(low + 1), inRow(low + 2), share);
}

/** The field at every pair of these rows and columns. Row by row. */
export function sampleField(field: Field, atRows: number[], atColumns: number[]): Float64Array {
  const { rows, columns } = field;
  const down = atRows.map((row) => stepOf(row, rows));
  const along = atColumns.map((column) => stepOf(column, columns));
  const width = along.length;
  // Each row of the grid is worked out once, and only if it is needed.
  const nothing = new Float64Array(width).fill(NaN);
  const known = new Map<number, Float64Array>();
  const inRow = (row: number): Float64Array => {
    if (row < 0 || row >= rows) return nothing;
    let values = known.get(row);
    if (!values) {
      values = new Float64Array(width);
      for (const [i, step] of along.entries()) values[i] = alongRow(field, row, step);
      known.set(row, values);
    }
    return values;
  };
  const values = new Float64Array(down.length * width);
  down.forEach(({ low, share }, j) => {
    const [before, from, to, after] = [inRow(low - 1), inRow(low), inRow(low + 1), inRow(low + 2)];
    for (let i = 0; i < width; i++) {
      values[j * width + i] = curveBetween(
        before[i] ?? NaN,
        from[i] ?? NaN,
        to[i] ?? NaN,
        after[i] ?? NaN,
        share,
      );
    }
  });
  return values;
}

/** Between two whole numbers: the one before, and how far it is on the way to the next. */
interface Step {
  low: number;
  share: number;
}

function alongRow({ at }: Field, row: number, { low, share }: Step): number {
  return curveBetween(at(row, low - 1), at(row, low), at(row, low + 1), at(row, low + 2), share);
}

function stepOf(at: number, count: number): Step {
  const nearest = Math.round(at);
  const exact = Math.abs(at - nearest) < ROUNDING ? nearest : at;
  if (!(exact >= 0 && exact <= count - 1)) return { low: OUTSIDE, share: 0 };
  return { low: Math.floor(exact), share: exact % 1 };
}
