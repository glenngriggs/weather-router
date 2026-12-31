/** Packs wind into the file format described in docs/WIND_FILE.md. */

const MAGIC = 'WIND';
const FORMAT_VERSION = 1;
const MISSING = -32768;
/** Finer than any source, and the strongest wind still fits in 16 bits. */
const METERS_PER_SECOND_PER_STEP = 0.01;
/** The engine refuses more. The strongest gust ever measured was 113 m/s (WMO, 1996). */
const STRONGEST_WIND_M_S = 150;
const SECONDS_PER_HOUR = 3600;

export type ModelName = 'HRRR' | 'RRFS' | 'RRFS 13 km' | 'ECMWF' | 'GFS' | 'AIFS';
export type WindAxes = 'grid' | 'true_north';
export type VariableName = 'wind_u' | 'wind_v' | 'gust';

// The names below use the spelling of the file header, because they are written to it as they are.

export interface LatLonGrid {
  kind: 'lat_lon';
  first_lat_deg: number;
  lat_step_deg: number;
  first_lon_deg: number;
  lon_step_deg: number;
  model_rows: number;
  model_columns: number;
  /** The last column is next to the first. True for every plain grid we read. */
  wraps: true;
}

export interface RotatedLatLonGrid {
  kind: 'rotated_lat_lon';
  south_pole_lat_deg: number;
  south_pole_lon_deg: number;
  first_lat_deg: number;
  lat_step_deg: number;
  first_lon_deg: number;
  lon_step_deg: number;
  model_rows: number;
  model_columns: number;
}

export interface LambertGrid {
  kind: 'lambert';
  earth_radius_m: number;
  tangent_lat_deg: number;
  central_lon_deg: number;
  first_lat_deg: number;
  first_lon_deg: number;
  step_m: number;
  model_rows: number;
  model_columns: number;
}

export interface ReducedGaussianGrid {
  kind: 'reduced_gaussian';
  n: number;
}

export type RectangularGrid = LatLonGrid | RotatedLatLonGrid | LambertGrid;
export type Grid = RectangularGrid | ReducedGaussianGrid;

export interface Crop {
  first_row: number;
  first_column: number;
  rows: number;
  columns: number;
}

export interface RowCrop {
  first_point: number;
  points: number;
}

export type CroppedGrid =
  | (RectangularGrid & { crop: Crop })
  | (ReducedGaussianGrid & { first_row: number; row_crops: RowCrop[] });

export interface WindVariable {
  name: VariableName;
  /** From `toWindInteger`, ordered by time, then row, then column. */
  integers: Int16Array<ArrayBuffer>;
}

export interface WindDescription {
  model: ModelName;
  source: string;
  runTimeUnixS: number;
  /** Last hour of the whole model run, even if the file stops earlier. */
  modelLastTimeUnixS: number;
  validTimesUnixS: number[];
  windAxes: WindAxes;
  grid: CroppedGrid;
  variables: WindVariable[];
}

export function countCells(grid: CroppedGrid): number {
  if (grid.kind === 'reduced_gaussian') {
    return grid.row_crops.reduce((sum, row) => sum + row.points, 0);
  }
  return grid.crop.rows * grid.crop.columns;
}

/** The value as it is stored in a wind file. NaN means missing. */
export function toWindInteger(metersPerSecond: number): number {
  if (Number.isNaN(metersPerSecond)) return MISSING;
  if (Math.abs(metersPerSecond) > STRONGEST_WIND_M_S) {
    throw new Error(`The model has an impossible wind of ${metersPerSecond} m/s.`);
  }
  return Math.round(metersPerSecond / METERS_PER_SECOND_PER_STEP);
}

export function fromWindInteger(integer: number): number {
  return integer === MISSING ? NaN : integer * METERS_PER_SECOND_PER_STEP;
}

export async function packWindFile(wind: WindDescription): Promise<Uint8Array<ArrayBuffer>> {
  checkMissingWind(wind);
  const zipped = new Uint8Array(await gzip(listContents(wind)));

  const file = new Uint8Array(MAGIC.length + 1 + zipped.length);
  file.set(new TextEncoder().encode(MAGIC));
  file[MAGIC.length] = FORMAT_VERSION;
  file.set(zipped, MAGIC.length + 1);
  return file;
}

/** A point without wind must be without it at every hour, in both parts of the wind. */
function checkMissingWind({ grid, runTimeUnixS, validTimesUnixS, variables }: WindDescription) {
  const cells = countCells(grid);
  const firstHour = variables.find(({ name }) => name === 'wind_u')?.integers.subarray(0, cells);
  for (const { name, integers } of variables.filter((variable) => variable.name !== 'gust')) {
    validTimesUnixS.forEach((time, step) => {
      const hour = (time - runTimeUnixS) / SECONDS_PER_HOUR;
      const values = integers.subarray(step * cells, (step + 1) * cells);
      if (values.every((value) => value === MISSING)) {
        throw new Error(`The model has no ${name} in this area at hour ${hour}.`);
      }
      if (values.some((value, i) => (value === MISSING) !== (firstHour?.[i] === MISSING))) {
        throw new Error(`Some points have ${name} at only part of the hours. See hour ${hour}.`);
      }
    });
  }
}

function listContents(wind: WindDescription): Uint8Array<ArrayBuffer>[] {
  const header = new TextEncoder().encode(JSON.stringify(describeHeader(wind)));
  const headerLength = new Uint8Array(Uint32Array.BYTES_PER_ELEMENT);
  new DataView(headerLength.buffer).setUint32(0, header.length, true);
  // The format is little endian. So is every computer that runs a current browser.
  const values = wind.variables.map(
    ({ integers }) => new Uint8Array(integers.buffer, integers.byteOffset, integers.byteLength),
  );
  return [headerLength, header, ...values];
}

function describeHeader(wind: WindDescription) {
  return {
    model: wind.model,
    source: wind.source,
    run_time_unix_s: wind.runTimeUnixS,
    model_last_time_unix_s: wind.modelLastTimeUnixS,
    valid_times_unix_s: wind.validTimesUnixS,
    wind_axes: wind.windAxes,
    grid: wind.grid,
    variables: wind.variables.map(({ name }) => ({
      name,
      units: 'm/s',
      scale: METERS_PER_SECOND_PER_STEP,
      offset: 0,
    })),
  };
}

/** Streams the parts, so that a large area is never in memory twice. */
function gzip(parts: Uint8Array<ArrayBuffer>[]): Promise<ArrayBuffer> {
  const joined = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
  return new Response(joined.pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
}
