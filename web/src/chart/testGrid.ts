/** Small made up wind for the tests of the chart. */

import type { WindGrid } from './windGrid';

/**
 * From the west, with these speeds row by row from the south, and one time after the other. Null
 * where no wind is known.
 */
export function westWind(
  rows: (number | null)[][],
  more: Partial<Omit<WindGrid, 'speedsKn' | 'rows' | 'columns'>> = {},
): WindGrid {
  const speedsKn = Float32Array.from(rows.flat(), (speedKn) => speedKn ?? NaN);
  return {
    southDeg: 0,
    westDeg: 0,
    latStepDeg: 1,
    lonStepDeg: 1,
    rows: rows.length / (more.times ?? 1),
    columns: rows[0]?.length ?? 0,
    firstUnixS: 0,
    times: 1,
    everyS: 3600,
    speedsKn,
    fromDeg: speedsKn.map((speedKn) => (Number.isNaN(speedKn) ? NaN : 270)),
    ...more,
  };
}
