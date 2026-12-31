/** Reads the surface current from NOAA's coastal and Great Lakes models (OFS). */

import { Bucket, type FileVersion } from '../weather/bucket';
import { cropLatLon, type LatLonBox } from '../weather/cropping';
import { settle } from '../weather/openMeteoReader';
import { MISSING, packWindFile, type Crop } from '../weather/windFile';
import type { Chunk, CoastalModel } from './coastalModels';

export interface CoastalRun {
  model: CoastalModel;
  timeUnixS: number;
  /** The hour of each file. */
  validTimesUnixS: number[];
  files: FileVersion[];
}

/** The rows we need from one chunk. */
interface RowBlock {
  chunk: Chunk;
  firstRow: number;
  rows: number;
}

type Integers = Int16Array<ArrayBuffer>;

const SECONDS_PER_HOUR = 3600;
/** The West Coast model runs once a day and takes an hour, so its last run can be this old. */
const HOURS_TO_LOOK_BACK = 26;
/** The points around the box are enough to interpolate. One more covers rounding. */
const MARGIN_CELLS = 1;
/** Half of Lake Michigan moves at less than 0.05 m/s, so whole centimeters are too coarse. */
const SCALE = 0.001;
const LAND = -99999;
/** The fastest tidal narrows on earth reach about 8 m/s (16 knots). More is a damaged file. */
const STRONGEST_CURRENT_M_S = 10;

const noaaBucket = new Bucket('noaa-nos-ofs-pds', 'us-east-1');

/** The complete runs of the last day, newest first. At least one, or it throws. */
export async function findCoastalRuns(
  model: CoastalModel,
  nowUnixS: number,
): Promise<CoastalRun[]> {
  const thisHour = Math.floor(nowUnixS / SECONDS_PER_HOUR);
  const runTimes = Array.from(
    { length: HOURS_TO_LOOK_BACK + 1 },
    (_, hoursBack) => (thisHour - hoursBack) * SECONDS_PER_HOUR,
  ).filter((time) => model.runHoursUtc.includes(new Date(time * 1000).getUTCHours()));
  const runs = await Promise.all(runTimes.map((time) => findRun(model, time)));
  const complete = runs.filter((run) => run !== null);
  if (complete.length === 0) throw new Error(`There is no recent run of ${model.name}.`);
  return complete;
}

/** Null if the run is not there yet, or not all of it. */
async function findRun(model: CoastalModel, timeUnixS: number): Promise<CoastalRun | null> {
  const { name, folder, firstHour, lastHour, everyHours, fileBytes } = model;
  const [day = '', hourUtc = ''] = new Date(timeUnixS * 1000).toISOString().split(/[T:]/);
  const start =
    `${folder}/netcdf/${day.replaceAll('-', '/')}/` +
    `${folder}.t${hourUtc}z.${day.replaceAll('-', '')}.regulargrid.f`;
  const stored = await noaaBucket.listFiles(start);
  const count = (lastHour - firstHour) / everyHours + 1;
  const hours = Array.from({ length: count }, (_, i) => firstHour + i * everyHours);
  const files = hours.flatMap((hour) => {
    const path = `${start}${String(hour).padStart(3, '0')}.nc`;
    return stored.find((file) => file.path === path) ?? [];
  });
  if (files.length < count) return null;
  if (files.some(({ sizeBytes }) => sizeBytes !== fileBytes)) {
    throw new Error(`NOAA changed its files for ${name}, and this site cannot read them yet.`);
  }
  const validTimesUnixS = hours.map((hour) => timeUnixS + hour * SECONDS_PER_HOUR);
  return { model, timeUnixS, validTimesUnixS, files };
}

/** Download for each forecast hour. 0 if the model has no water in this area. */
export function bytesPerHour(model: CoastalModel, box: LatLonBox): number {
  const crop = cropLatLon(model.grid, box, MARGIN_CELLS);
  if (crop === null) return 0;
  const rows = listRowBlocks(model, crop).reduce((sum, block) => sum + block.rows, 0);
  return 2 * rows * model.chunkColumns * Float32Array.BYTES_PER_ELEMENT;
}

/** The current in these files of a run, or null if there is no water in the area. */
export async function readCoastalFile(
  run: CoastalRun,
  box: LatLonBox,
  fileNumbers: number[],
): Promise<Uint8Array<ArrayBuffer> | null> {
  const { model, timeUnixS } = run;
  const crop = cropLatLon(model.grid, box, MARGIN_CELLS);
  if (crop === null) return null;
  const cells = crop.rows * crop.columns;
  const u = new Int16Array(cells * fileNumbers.length).fill(MISSING);
  const v = u.slice();
  const stop = new AbortController();
  const hours = fileNumbers.map((fileNumber, step) => {
    const partOfHour = (all: Integers) => all.subarray(step * cells, (step + 1) * cells);
    return readHour(run, fileNumber, crop, partOfHour(u), partOfHour(v), stop);
  });
  const validTimesUnixS = await settle(hours, stop);
  return packWindFile({
    model: model.name,
    source: noaaBucket.url(run.files[0]?.path ?? model.folder),
    runTimeUnixS: timeUnixS,
    modelLastTimeUnixS: timeUnixS + model.lastHour * SECONDS_PER_HOUR,
    validTimesUnixS,
    windAxes: 'true_north',
    grid: { ...model.grid, crop },
    variables: [
      { name: 'current_u', units: 'm/s', scale: SCALE, integers: u },
      { name: 'current_v', units: 'm/s', scale: SCALE, integers: v },
    ],
  });
}

/** Fills in one hour and returns the time that is written in the file. */
async function readHour(
  { model, files, validTimesUnixS }: CoastalRun,
  fileNumber: number,
  crop: Crop,
  u: Integers,
  v: Integers,
  stop: AbortController,
): Promise<number> {
  const [file, expectedUnixS] = [files[fileNumber], validTimesUnixS[fileNumber]];
  if (!file) throw new Error(`${model.name} has no file number ${fileNumber}.`);
  const read = async (offset: number, sizeBytes: number) =>
    new DataView((await noaaBucket.readRange(file, offset, sizeBytes, stop.signal)).buffer);
  const readBlock = async (block: RowBlock, chunkOffset: number, integers: Integers) => {
    const rowBytes = model.chunkColumns * Float32Array.BYTES_PER_ELEMENT;
    const offset = chunkOffset + (block.firstRow - block.chunk.firstRow) * rowBytes;
    copyBlock(model, await read(offset, block.rows * rowBytes), block, crop, integers);
  };
  const [time] = await settle(
    [
      read(model.timeOffset, Float64Array.BYTES_PER_ELEMENT),
      ...listRowBlocks(model, crop).flatMap((block) => [
        readBlock(block, block.chunk.uOffset, u),
        readBlock(block, block.chunk.vOffset, v),
      ]),
    ],
    stop,
  );
  // Some models write times that are off by a millionth of a second.
  const timeUnixS = model.timeZeroUnixS + Math.round(time.getFloat64(0, true));
  if (timeUnixS !== expectedUnixS) {
    throw new Error(`A file of ${model.name} is for another hour than its name says.`);
  }
  return timeUnixS;
}

function listRowBlocks({ chunks, chunkColumns }: CoastalModel, crop: Crop): RowBlock[] {
  return chunks.flatMap((chunk) => {
    const isBeside =
      chunk.firstColumn >= crop.first_column + crop.columns ||
      chunk.firstColumn + chunkColumns <= crop.first_column;
    const firstRow = Math.max(chunk.firstWaterRow, crop.first_row);
    const rows = Math.min(chunk.lastWaterRow + 1, crop.first_row + crop.rows) - firstRow;
    return isBeside || rows <= 0 ? [] : [{ chunk, firstRow, rows }];
  });
}

function copyBlock(
  { chunkColumns, name }: CoastalModel,
  values: DataView,
  { chunk, firstRow, rows }: RowBlock,
  crop: Crop,
  integers: Integers,
): void {
  const firstColumn = Math.max(chunk.firstColumn, crop.first_column);
  const endColumn = Math.min(chunk.firstColumn + chunkColumns, crop.first_column + crop.columns);
  for (let row = 0; row < rows; row++) {
    const cropRowStart = (firstRow + row - crop.first_row) * crop.columns;
    for (let column = firstColumn; column < endColumn; column++) {
      const position = row * chunkColumns + column - chunk.firstColumn;
      const value = values.getFloat32(position * Float32Array.BYTES_PER_ELEMENT, true);
      if (value === LAND) continue;
      if (!(Math.abs(value) <= STRONGEST_CURRENT_M_S)) {
        throw new Error(`${name} has an impossible current of ${value} m/s.`);
      }
      integers[cropRowStart + column - crop.first_column] = Math.round(value / SCALE);
    }
  }
}
