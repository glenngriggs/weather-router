/** Packs wind, current or waves into the file format described in docs/WIND_FILE.md. */

const MAGIC = 'WIND';
const FORMAT_VERSION = 1;
export const MISSING = -32768;
/** Finer than anything in the Open-Meteo bucket, and the strongest wind still fits in 16 bits. */
const COMMON_SCALE = 0.01;
/** The engine refuses more. The strongest gust ever measured was 113 m/s (WMO, 1996). */
const LARGEST_VALUE = 150;
const SECONDS_PER_HOUR = 3600;

export type WindAxes = 'grid' | 'true_north';
export type VariableName =
  | 'wind_u'
  | 'wind_v'
  | 'gust'
  | 'current_u'
  | 'current_v'
  | 'wave_height'
  | 'wave_period'
  | 'wave_east'
  | 'wave_north';

// The names below use the spelling of the file header, because they are written to it as they are.

export interface LatLonGrid {
  kind: 'lat_lon';
  first_lat_deg: number;
  lat_step_deg: number;
  first_lon_deg: number;
  lon_step_deg: number;
  model_rows: number;
  model_columns: number;
  /** The last column is next to the first. */
  wraps: boolean;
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

export interface FileVariable {
  name: VariableName;
  units: 'm/s' | 'm' | 's';
  /** What an integer has to be multiplied by. */
  scale: number;
  /** Ordered by time, then row, then column. */
  integers: Int16Array<ArrayBuffer>;
}

export interface WindDescription {
  model: string;
  source: string;
  runTimeUnixS: number;
  /** Last hour of the whole model run, even if the file stops earlier. */
  modelLastTimeUnixS: number;
  validTimesUnixS: number[];
  windAxes: WindAxes;
  grid: CroppedGrid;
  variables: FileVariable[];
}

export function countCells(grid: CroppedGrid): number {
  if (grid.kind === 'reduced_gaussian') {
    return grid.row_crops.reduce((sum, row) => sum + row.points, 0);
  }
  return grid.crop.rows * grid.crop.columns;
}

/** A variable with values from `toFileInteger`. */
export function fileVariable(
  name: VariableName,
  units: FileVariable['units'],
  integers: Int16Array<ArrayBuffer>,
): FileVariable {
  return { name, units, scale: COMMON_SCALE, integers };
}

/** The value as it is stored in a file. NaN means missing. */
export function toFileInteger(value: number): number {
  if (Number.isNaN(value)) return MISSING;
  if (Math.abs(value) > LARGEST_VALUE) {
    throw new Error(`The model has an impossible value of ${value}.`);
  }
  return Math.round(value / COMMON_SCALE);
}

export function fromFileInteger(integer: number): number {
  return integer === MISSING ? NaN : integer * COMMON_SCALE;
}

/** The values as a file, or null if the model has none in this area. */
export async function packWindFile(wind: WindDescription): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!hasValues(wind)) return null;
  checkMissing(wind);
  const zipped = new Uint8Array(await gzip(listContents(wind)));

  const file = new Uint8Array(MAGIC.length + 1 + zipped.length);
  file.set(new TextEncoder().encode(MAGIC));
  file[MAGIC.length] = FORMAT_VERSION;
  file.set(zipped, MAGIC.length + 1);
  return file;
}

/** RRFS 13 km has empty corners, and the ocean models have no lakes. */
function hasValues({ variables }: WindDescription): boolean {
  return variables.some(({ integers }) => integers.some((value) => value !== MISSING));
}

/**
 * An hour without any value is a lost hour. A point without wind must also be without it at
 * every hour, in both parts of the wind. Current may come and go where a flat falls dry.
 */
function checkMissing({ grid, runTimeUnixS, validTimesUnixS, variables }: WindDescription) {
  const cells = countCells(grid);
  const firstWind = variables.find(({ name }) => name === 'wind_u')?.integers.subarray(0, cells);
  for (const { name, integers } of variables.filter((variable) => variable.name !== 'gust')) {
    validTimesUnixS.forEach((time, step) => {
      const hour = (time - runTimeUnixS) / SECONDS_PER_HOUR;
      const values = integers.subarray(step * cells, (step + 1) * cells);
      if (values.every((value) => value === MISSING)) {
        throw new Error(`The model has no ${name} in this area at hour ${hour}.`);
      }
      if (firstWind && values.some((value, i) => isMissing(value) !== isMissing(firstWind[i]))) {
        throw new Error(`Some points have ${name} at only part of the hours. See hour ${hour}.`);
      }
    });
  }
}

function isMissing(integer: number | undefined): boolean {
  return integer === MISSING;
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
    variables: wind.variables.map(({ name, units, scale }) => ({ name, units, scale, offset: 0 })),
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

/** Whether a file from the site is all there. Files that were packed here need no check. */
export async function isWholeFile(file: Uint8Array<ArrayBuffer>): Promise<boolean> {
  const start = new TextDecoder().decode(file.subarray(0, MAGIC.length));
  if (start !== MAGIC || file[MAGIC.length] !== FORMAT_VERSION) return false;
  try {
    const zipped = new Blob([file.subarray(MAGIC.length + 1)]).stream();
    const unzipped = zipped.pipeThrough(new DecompressionStream('gzip'));
    // At the end of a gzip stream are its length and a check sum, and the browser compares both.
    await new Response(unzipped).arrayBuffer();
    return true;
  } catch {
    return false;
  }
}
