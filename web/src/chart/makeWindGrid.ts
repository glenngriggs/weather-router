/** Takes the wind of some files onto one small grid for the chart. */

import type { WeatherFiles } from '../engine/engine';
import { toRadians } from '../position';
import type { TimeSpan } from '../weather/bestWind';
import { gridTurnDeg, insideEdgeNm, type LatLonBox } from '../weather/cropping';
import { finderOfPoints, type PointsAround } from '../weather/pointsAround';
import {
  MISSING,
  countCells,
  type CroppedGrid,
  type VariableName,
  type WindAxes,
} from '../weather/windFile';
import { FADE_NM, shareInside } from './fade';
import { curveBetween } from './smoothCurve';
import { blendDirections, positionIn, toBearingDeg, type WindGrid } from './windGrid';

/** The part of the header in docs/WIND_FILE.md that is needed here. */
interface Header {
  valid_times_unix_s: number[];
  model_last_time_unix_s: number;
  wind_axes: WindAxes;
  grid: CroppedGrid;
  variables: { name: VariableName; scale: number; offset: number }[];
}

/** The wind of one moment at the points of the small grid. */
interface Moment {
  speedsKn: Float32Array;
  fromDeg: Float32Array;
}

interface GridSize {
  longestSideCells?: number;
  /** In latitude and longitude, instead of as fine as the cells allow. */
  stepDeg?: number;
  everyHours?: number;
}

const SECONDS_PER_HOUR = 3600;
/** Bytes before the packed part of a file. */
const FILE_START = 5;
const KN_PER_M_PER_S = SECONDS_PER_HOUR / 1852;
/** Enough for barbs and smooth edges, and a passage of ten days stays small. */
const LONGEST_SIDE_CELLS = 150;
/** The finest model has a point every 1.6 miles. */
const SMALLEST_STEP_DEG = 2 / 60;
/** The last hours of a model fade into the next one, as in the engine (best_wind.rs). */
const FADE_S = 6 * SECONDS_PER_HOUR;

/**
 * At each place and hour the first file that has wind there counts. Near its edge and in its last
 * hours it fades into the next one, or the chart would have a straight line there.
 */
export async function makeWindGrid(
  files: WeatherFiles,
  box: LatLonBox,
  span: TimeSpan,
  size: GridSize = {},
): Promise<WindGrid> {
  const grid = emptyGrid(box, span, size);
  // The best file comes last and covers the others. One after the other, because the wind of an
  // ocean is large.
  for (const file of files.toReversed()) addFile(await unpack(file), grid);
  return grid;
}

function emptyGrid(
  box: LatLonBox,
  span: TimeSpan,
  { longestSideCells = LONGEST_SIDE_CELLS, stepDeg, everyHours = 1 }: GridSize,
): WindGrid {
  const { southDeg, westDeg, northDeg, eastDeg } = box;
  const heightDeg = northDeg - southDeg;
  const widthDeg = (((eastDeg - westDeg) % 360) + 360) % 360 || 360;
  const narrowing = Math.cos(toRadians((southDeg + northDeg) / 2));
  const evenStepDeg = Math.max(
    SMALLEST_STEP_DEG,
    Math.max(heightDeg, widthDeg * narrowing) / longestSideCells,
  );
  const latStepDeg = stepDeg ?? evenStepDeg;
  const lonStepDeg = stepDeg ?? evenStepDeg / narrowing;
  const [rows, columns] = [heightDeg / latStepDeg, widthDeg / lonStepDeg].map(
    (cells) => Math.ceil(cells) + 1,
  ) as [number, number];
  const everyS = everyHours * SECONDS_PER_HOUR;
  const firstTime = Math.floor(span.fromUnixS / everyS);
  const times = Math.ceil(span.untilUnixS / everyS) - firstTime + 1;
  const empty = () => new Float32Array(rows * columns * times).fill(NaN);
  return {
    southDeg,
    westDeg,
    latStepDeg,
    lonStepDeg,
    rows,
    columns,
    firstUnixS: firstTime * everyS,
    times,
    everyS,
    speedsKn: empty(),
    fromDeg: empty(),
  };
}

async function unpack(file: Uint8Array<ArrayBuffer>) {
  const packed = new Blob([file.subarray(FILE_START)]);
  const stream = packed.stream().pipeThrough(new DecompressionStream('gzip'));
  const bytes = await new Response(stream).arrayBuffer();
  const headerBytes = new DataView(bytes).getUint32(0, true);
  const headerText = new TextDecoder().decode(new Uint8Array(bytes, 4, headerBytes));
  const header = JSON.parse(headerText) as Header;
  const count = countCells(header.grid);
  const steps = header.valid_times_unix_s.length;
  /** In knots, at one time. */
  const readStep = (name: VariableName, step: number, cells: number[]) => {
    const at = header.variables.findIndex((variable) => variable.name === name);
    const { scale = NaN, offset = NaN } = header.variables[at] ?? {};
    const firstByte = 4 + headerBytes + (at * steps + step) * count * Int16Array.BYTES_PER_ELEMENT;
    // A copy, because the numbers do not have to start at an even byte. All browsers read them from
    // the low end, as they are in the file.
    const lastByte = firstByte + count * Int16Array.BYTES_PER_ELEMENT;
    const integers = new Int16Array(bytes.slice(firstByte, lastByte));
    return Float32Array.from(cells, (cell) => {
      const integer = integers[cell] ?? MISSING;
      return integer === MISSING ? NaN : (integer * scale + offset) * KN_PER_M_PER_S;
    });
  };
  return { header, readStep };
}

function addFile({ header, readStep }: Awaited<ReturnType<typeof unpack>>, out: WindGrid): void {
  const { grid, wind_axes, valid_times_unix_s: times } = header;
  const find = finderOfPoints(grid);
  const { cells, keep } = listCells();
  const points = Array.from({ length: out.rows * out.columns }, (_, i) => {
    const place = positionIn(out, Math.floor(i / out.columns), i % out.columns);
    return {
      around: keep(find(place)),
      turnDeg: gridTurnDeg(grid, wind_axes, place),
      edgeShare: insideEdgeNm(grid, place) / FADE_NM,
    };
  });
  const readMoment = (step: number): Moment => {
    const [u, v] = [readStep('wind_u', step, cells), readStep('wind_v', step, cells)];
    const speeds = u.map((east, cell) => Math.hypot(east, v[cell] ?? NaN));
    return {
      speedsKn: Float32Array.from(points, ({ around }) => speedAt(speeds, around)),
      fromDeg: Float32Array.from(points, ({ around, turnDeg }) => {
        return (directionAt(u, v, around) + turnDeg + 360) % 360;
      }),
    };
  };
  const kept = new Map<number, Moment>();
  const momentAt = (step: number): Moment => {
    const moment = kept.get(step) ?? readMoment(step);
    kept.set(step, moment);
    return moment;
  };
  for (let time = 0; time < out.times; time++) {
    const unixS = out.firstUnixS + time * out.everyS;
    const next = times.findIndex((time) => time >= unixS);
    const [to, from] = [times[next], times[next - 1]];
    if (to === undefined || (from === undefined && to !== unixS)) continue;
    for (const step of kept.keys()) if (step < next - 1) kept.delete(step);
    const later = to === unixS || from === undefined ? 1 : (unixS - from) / (to - from);
    const now = later === 1 ? momentAt(next) : mix(momentAt(next - 1), momentAt(next), () => later);
    // The edge of the model is already counted, and better than from this grid. What is left are holes.
    const at = (row: number, column: number) => {
      const point = row * out.columns + column;
      return (points[point]?.edgeShare ?? 0) > 0 ? (now.speedsKn[point] ?? NaN) : 0;
    };
    const inside = shareInside({ ...out, at }, { isOutsideKnown: true });
    const timeShare = (header.model_last_time_unix_s - unixS) / FADE_S;
    const first = time * points.length;
    const before = {
      speedsKn: out.speedsKn.subarray(first, first + points.length),
      fromDeg: out.fromDeg.subarray(first, first + points.length),
    };
    const mixed = mix(before, now, (i) =>
      Math.max(0, Math.min(1, timeShare, points[i]?.edgeShare ?? 1, inside[i] ?? 1)),
    );
    out.speedsKn.set(mixed.speedsKn, first);
    out.fromDeg.set(mixed.fromDeg, first);
  }
}

/** Only the points that are needed, because the file of an ocean has many more. */
function listCells() {
  const cells: number[] = [];
  const places = new Map<number, number>();
  const placeOf = (cell: number) => {
    if (cell < 0) return cell;
    const place = places.get(cell) ?? cells.push(cell) - 1;
    places.set(cell, place);
    return place;
  };
  const keep = (around: PointsAround) => ({ ...around, cells: around.cells.map(placeOf) });
  return { cells, keep };
}

/** Speed and direction apart. What only one of them knows counts in full. */
function mix(one: Moment, other: Moment, shareOfOther: (point: number) => number): Moment {
  const mixed = { speedsKn: other.speedsKn.slice(), fromDeg: other.fromDeg.slice() };
  one.speedsKn.forEach((speedKn, i) => {
    const [share, otherKn = NaN] = [shareOfOther(i), other.speedsKn[i]];
    if (Number.isNaN(speedKn) || (share === 1 && !Number.isNaN(otherKn))) return;
    const fromDeg = one.fromDeg[i] ?? NaN;
    const isAlone = Number.isNaN(otherKn);
    mixed.speedsKn[i] = isAlone ? speedKn : speedKn + share * (otherKn - speedKn);
    mixed.fromDeg[i] = isAlone
      ? fromDeg
      : blendDirections([
          { share: 1 - share, fromDeg },
          { share, fromDeg: other.fromDeg[i] ?? NaN },
        ]);
  });
  return mixed;
}

function speedAt(speeds: Float32Array, { cells, shares, rowShare }: PointsAround): number {
  const at = (point: number) => speeds[cells[point] ?? -1] ?? NaN;
  const [first = NaN, second = NaN, third = NaN, fourth = NaN] = shares.map((share, row) =>
    curveBetween(at(4 * row), at(4 * row + 1), at(4 * row + 2), at(4 * row + 3), share),
  );
  return curveBetween(first, second, third, fourth, rowShare);
}

/** From the four points next to the place. */
function directionAt(
  u: Float32Array,
  v: Float32Array,
  { cells, shares, rowShare }: PointsAround,
): number {
  let [east, north] = [0, 0];
  for (const row of [1, 2]) {
    for (const column of [1, 2]) {
      const [cell = -1, share = 0] = [cells[4 * row + column], shares[row]];
      const part = (row === 1 ? 1 - rowShare : rowShare) * (column === 1 ? 1 - share : share);
      if (part === 0) continue;
      east += part * (u[cell] ?? NaN);
      north += part * (v[cell] ?? NaN);
    }
  }
  return toBearingDeg(-east, -north);
}
