/**
 * The forecast wind on one small, even grid: for the barbs, the shading and the saved example.
 * It is only for the eye. The route is worked out by the engine from the full files.
 */

import { normalizeLonDeg, toRadians, type Position } from '../position';
import type { TimeSpan } from '../weather/bestWind';
import type { LatLonBox } from '../weather/cropping';
import { sampleAt, type Field } from './smoothCurve';

export interface WindGrid {
  southDeg: number;
  westDeg: number;
  latStepDeg: number;
  lonStepDeg: number;
  rows: number;
  columns: number;
  firstUnixS: number;
  /** How many times there are, and the seconds between them. */
  times: number;
  everyS: number;
  /** In the order time, row, column. Not a number where no model has wind. */
  speedsKn: Float32Array;
  fromDeg: Float32Array;
}

export interface Wind {
  speedKn: number;
  fromDeg: number;
}

/** With less of a common direction than this, the nearest point decides. */
const SMALLEST_SHARE = 0.05;

export function positionIn(grid: WindGrid, row: number, column: number): Position {
  return {
    latDeg: grid.southDeg + row * grid.latStepDeg,
    lonDeg: normalizeLonDeg(grid.westDeg + column * grid.lonStepDeg),
  };
}

/** The row and column at a place. West of the grid is a column far to the east of it. */
export function placeIn(grid: WindGrid, { latDeg, lonDeg }: Position) {
  return {
    row: (latDeg - grid.southDeg) / grid.latStepDeg,
    column: degreesEast(grid.westDeg, lonDeg) / grid.lonStepDeg,
  };
}

function degreesEast(fromDeg: number, toDeg: number): number {
  return (((toDeg - fromDeg) % 360) + 360) % 360;
}

export function holdsAll(grid: WindGrid, box: LatLonBox): boolean {
  const { rows, columns } = grid;
  const corner = placeIn(grid, { latDeg: box.southDeg, lonDeg: box.westDeg });
  const width = degreesEast(box.westDeg, box.eastDeg) / grid.lonStepDeg;
  const height = (box.northDeg - box.southDeg) / grid.latStepDeg;
  return corner.row >= 0 && corner.row + height <= rows - 1 && corner.column + width <= columns - 1;
}

/** Null outside the grid and where no model has wind. */
export function windAt(grid: WindGrid, place: Position, unixS: number): Wind | null {
  const { row, column } = placeIn(grid, place);
  const speedKn = sampleAt(speedsAt(grid, unixS), row, column);
  return Number.isNaN(speedKn) ? null : { speedKn, fromDeg: directionAt(grid, place, unixS) };
}

/** The speed at the points of the grid. Speed is added up as speed, as in the engine. */
export function speedsAt(grid: WindGrid, unixS: number): Field {
  const { rows, columns, speedsKn } = grid;
  const { first, later } = timesAround(grid, unixS);
  const at = (row: number, column: number) => {
    if (row < 0 || row >= rows || column < 0 || column >= columns) return NaN;
    const point = first + row * columns + column;
    const speedKn = speedsKn[point] ?? NaN;
    if (later === 0) return speedKn;
    return speedKn + later * ((speedsKn[point + rows * columns] ?? NaN) - speedKn);
  };
  return { rows, columns, at };
}

/** Where the values before this moment begin, and how far it is on the way to the next ones. */
function timesAround({ rows, columns, times, firstUnixS, everyS }: WindGrid, unixS: number) {
  const time = (unixS - firstUnixS) / everyS;
  if (!(time >= 0 && time <= times - 1)) return { first: NaN, later: 0 };
  return { first: Math.floor(time) * rows * columns, later: time % 1 };
}

/** From the four points around the place, at both times. Only for a place with wind. */
function directionAt(grid: WindGrid, place: Position, unixS: number): number {
  const { rows, columns, fromDeg } = grid;
  const { first, later } = timesAround(grid, unixS);
  const { row, column } = placeIn(grid, place);
  const [south, west] = [
    Math.min(Math.floor(row), rows - 1),
    Math.min(Math.floor(column), columns - 1),
  ];
  const parts = [0, 1].flatMap((time) =>
    [0, 1].flatMap((up) =>
      [0, 1].map((right) => ({
        share:
          Math.abs(1 - time - later) *
          Math.abs(1 - up - (row - south)) *
          Math.abs(1 - right - (column - west)),
        fromDeg: fromDeg[first + (time * rows + south + up) * columns + west + right] ?? NaN,
      })),
    ),
  );
  return blendDirections(parts.filter((part) => part.share > 0));
}

/** The direction in the middle. If they cancel each other, the one with the largest share. */
export function blendDirections(parts: { share: number; fromDeg: number }[]): number {
  let [east, north] = [0, 0];
  let largest = { share: 0, fromDeg: 0 };
  for (const part of parts) {
    const fromRad = toRadians(part.fromDeg);
    east += part.share * Math.sin(fromRad);
    north += part.share * Math.cos(fromRad);
    if (part.share > largest.share) largest = part;
  }
  if (Math.hypot(east, north) < SMALLEST_SHARE) return largest.fromDeg;
  return toBearingDeg(east, north);
}

export function toBearingDeg(east: number, north: number): number {
  return ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;
}

/** The strongest wind at any of these places at the times of the grid in this span. Null if none is known. */
export function strongestWindIn(
  grid: WindGrid,
  places: Position[],
  { fromUnixS, untilUnixS }: TimeSpan,
): (Wind & Position & { unixS: number }) | null {
  let strongest: ReturnType<typeof strongestWindIn> = null;
  for (let time = 0; time < grid.times; time++) {
    const unixS = grid.firstUnixS + time * grid.everyS;
    if (unixS < fromUnixS || unixS > untilUnixS) continue;
    for (const { latDeg, lonDeg } of places) {
      const wind = windAt(grid, { latDeg, lonDeg }, unixS);
      if (wind && wind.speedKn > (strongest?.speedKn ?? 0)) {
        strongest = { ...wind, latDeg, lonDeg, unixS };
      }
    }
  }
  return strongest;
}
