/**
 * The forecast wind on one small, even grid: for the barbs, the shading and the saved example.
 * It is only for the eye. The route is worked out by the engine from the full files.
 */

import { normalizeLonDeg, toRadians, type Position } from '../position';
import type { WeatherFiles } from '../engine/engine';
import type { TimeSpan } from '../weather/bestWind';
import { gridTurnDeg, listArrayPieces, nearestPoint, type LatLonBox } from '../weather/cropping';
import {
  MISSING,
  countCells,
  type CroppedGrid,
  type VariableName,
  type WindAxes,
} from '../weather/windFile';

export interface WindGrid {
  southDeg: number;
  westDeg: number;
  latStepDeg: number;
  lonStepDeg: number;
  rows: number;
  columns: number;
  firstUnixS: number;
  hours: number;
  /** Tenths of a knot, in the order hour, row, column. Null where no model has wind. */
  toEast: (number | null)[];
  toNorth: (number | null)[];
}

export interface Wind {
  speedKn: number;
  fromDeg: number;
}

/** The part of the header in docs/WIND_FILE.md that is needed here. */
interface Header {
  valid_times_unix_s: number[];
  wind_axes: WindAxes;
  grid: CroppedGrid;
  variables: { name: VariableName; scale: number; offset: number }[];
}

/** Bytes before the packed part of a file. */
const FILE_START = 5;
const SECONDS_PER_HOUR = 3600;
const KN_PER_M_PER_S = SECONDS_PER_HOUR / 1852;
const TENTHS = 10;
/** Enough for barbs and smooth edges, and a passage of ten days stays small. */
const LONGEST_SIDE_CELLS = 40;
/** The finest model has a point every 1.6 miles. */
const SMALLEST_STEP_DEG = 2 / 60;

/** At each place and hour the first file that has wind there counts. */
export async function makeWindGrid(
  files: WeatherFiles,
  box: LatLonBox,
  span: TimeSpan,
  longestSideCells = LONGEST_SIDE_CELLS,
): Promise<WindGrid> {
  const grid = emptyGrid(box, span, longestSideCells);
  // One after the other, because the wind of an ocean is large.
  for (const file of files) fillFrom(await unpack(file), grid);
  return grid;
}

function emptyGrid(box: LatLonBox, span: TimeSpan, longestSideCells: number): WindGrid {
  const { southDeg, westDeg, northDeg, eastDeg } = box;
  const heightDeg = northDeg - southDeg;
  const widthDeg = (((eastDeg - westDeg) % 360) + 360) % 360 || 360;
  const narrowing = Math.cos(toRadians((southDeg + northDeg) / 2));
  const latStepDeg = Math.max(
    SMALLEST_STEP_DEG,
    Math.max(heightDeg, widthDeg * narrowing) / longestSideCells,
  );
  const lonStepDeg = latStepDeg / narrowing;
  const [rows, columns] = [heightDeg / latStepDeg, widthDeg / lonStepDeg].map(
    (cells) => Math.ceil(cells) + 1,
  ) as [number, number];
  const firstHour = Math.floor(span.fromUnixS / SECONDS_PER_HOUR);
  const hours = Math.ceil(span.untilUnixS / SECONDS_PER_HOUR) - firstHour + 1;
  const empty = () => new Array<number | null>(rows * columns * hours).fill(null);
  return {
    southDeg,
    westDeg,
    latStepDeg,
    lonStepDeg,
    rows,
    columns,
    firstUnixS: firstHour * SECONDS_PER_HOUR,
    hours,
    toEast: empty(),
    toNorth: empty(),
  };
}

async function unpack(file: Uint8Array<ArrayBuffer>) {
  const packed = new Blob([file.subarray(FILE_START)]);
  const stream = packed.stream().pipeThrough(new DecompressionStream('gzip'));
  const view = new DataView(await new Response(stream).arrayBuffer());
  const headerBytes = view.getUint32(0, true);
  const headerText = new TextDecoder().decode(new Uint8Array(view.buffer, 4, headerBytes));
  const header = JSON.parse(headerText) as Header;
  const cells = countCells(header.grid);
  const steps = header.valid_times_unix_s.length;
  const variables = ['wind_u', 'wind_v'].map((name) => {
    const at = header.variables.findIndex((variable) => variable.name === name);
    const { scale = NaN, offset = NaN } = header.variables[at] ?? {};
    const firstByte = 4 + headerBytes + at * cells * steps * Int16Array.BYTES_PER_ELEMENT;
    return (step: number, cell: number) => {
      const byte = firstByte + (step * cells + cell) * Int16Array.BYTES_PER_ELEMENT;
      const integer = view.getInt16(byte, true);
      return integer === MISSING ? NaN : integer * scale + offset;
    };
  });
  return { header, variables };
}

function fillFrom({ header, variables }: Awaited<ReturnType<typeof unpack>>, out: WindGrid): void {
  const { grid, wind_axes, valid_times_unix_s: times } = header;
  const [readU, readV] = variables;
  if (!readU || !readV) return;
  const pieces = listArrayPieces(grid);
  const places = Array.from({ length: out.rows * out.columns }, (_, i) => {
    const place = positionIn(out, Math.floor(i / out.columns), i % out.columns);
    const turnRad = toRadians(gridTurnDeg(grid, wind_axes, place));
    return { cell: cellAt(grid, pieces, place), sin: Math.sin(turnRad), cos: Math.cos(turnRad) };
  });
  for (let hour = 0; hour < out.hours; hour++) {
    const unixS = out.firstUnixS + hour * SECONDS_PER_HOUR;
    const next = times.findIndex((time) => time >= unixS);
    const [to, from] = [times[next], times[next - 1]];
    if (to === undefined || (from === undefined && to !== unixS)) continue;
    const share = from === undefined ? 1 : (unixS - from) / (to - from);
    const before = from === undefined ? next : next - 1;
    places.forEach(({ cell, sin, cos }, i) => {
      const slot = hour * places.length + i;
      if (cell === null || out.toEast[slot] !== null) return;
      const [u, v] = [readU, readV].map(
        (read) => read(before, cell) + share * (read(next, cell) - read(before, cell)),
      ) as [number, number];
      if (Number.isNaN(u + v)) return;
      const tenths = KN_PER_M_PER_S * TENTHS;
      out.toEast[slot] = Math.round((u * cos + v * sin) * tenths);
      out.toNorth[slot] = Math.round((v * cos - u * sin) * tenths);
    });
  }
}

/** Where the file has the point nearest to a place. */
function cellAt(
  grid: CroppedGrid,
  pieces: ReturnType<typeof listArrayPieces>,
  place: Position,
): number | null {
  const point = nearestPoint(grid, place);
  if (!point) return null;
  const piece = pieces.find(
    ({ row, firstColumn, columns }) =>
      row === point.row && point.column >= firstColumn && point.column < firstColumn + columns,
  );
  return piece ? piece.firstCell + point.column - piece.firstColumn : null;
}

export function positionIn(grid: WindGrid, row: number, column: number): Position {
  return {
    latDeg: grid.southDeg + row * grid.latStepDeg,
    lonDeg: normalizeLonDeg(grid.westDeg + column * grid.lonStepDeg),
  };
}

/** Null outside the grid and where no model has wind. */
export function windAt(grid: WindGrid, place: Position, unixS: number): Wind | null {
  const row = (place.latDeg - grid.southDeg) / grid.latStepDeg;
  const column = ((((place.lonDeg - grid.westDeg) % 360) + 360) % 360) / grid.lonStepDeg;
  const hour = (unixS - grid.firstUnixS) / SECONDS_PER_HOUR;
  const [east, north] = [grid.toEast, grid.toNorth].map((values) =>
    blend(hour, grid.hours, (h) =>
      blend(row, grid.rows, (r) =>
        blend(column, grid.columns, (c) => valueAt(grid, values, h, r, c)),
      ),
    ),
  ) as [number, number];
  if (Number.isNaN(east + north)) return null;
  return {
    speedKn: Math.hypot(east, north) / TENTHS,
    fromDeg: ((Math.atan2(-east, -north) * 180) / Math.PI + 360) % 360,
  };
}

/** The strongest wind at any of these places in full hours of this time. Null if none is known. */
export function strongestWindIn(
  grid: WindGrid,
  places: Position[],
  { fromUnixS, untilUnixS }: TimeSpan,
): (Wind & Position & { unixS: number }) | null {
  let strongest: ReturnType<typeof strongestWindIn> = null;
  for (let hour = 0; hour < grid.hours; hour++) {
    const unixS = grid.firstUnixS + hour * SECONDS_PER_HOUR;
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

function valueAt(
  { rows, columns }: WindGrid,
  values: (number | null)[],
  hour: number,
  row: number,
  column: number,
): number {
  return values[(hour * rows + row) * columns + column] ?? NaN;
}

/** Between two whole numbers. Not a number outside of the range. */
function blend(at: number, count: number, read: (whole: number) => number): number {
  if (!(at >= 0 && at <= count - 1)) return NaN;
  const [low, share] = [Math.floor(at), at % 1];
  if (share === 0) return read(low);
  return (1 - share) * read(low) + share * read(low + 1);
}
