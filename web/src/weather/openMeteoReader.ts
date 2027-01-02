/** Finds forecast runs in the Open-Meteo bucket and turns one into a file for the engine. */

import { OmDataType, OmFileReader } from '@openmeteo/file-reader';
import { FileChangedError, openMeteoBucket, type FileVersion } from './bucket';
import {
  cropGrid,
  listArrayPieces,
  storedShape,
  type ArrayPiece,
  type LatLonBox,
} from './cropping';
import { correctHabits } from './habits';
import { expectedHours, type OpenMeteoModel } from './openMeteoModels';
import { RemoteOmFile } from './remoteOmFile';
import { oldRunNotice } from './runAge';
import {
  MISSING,
  countCells,
  fileVariable,
  fromFileInteger,
  packWindFile,
  toFileInteger,
  type CroppedGrid,
  type FileVariable,
} from './windFile';

/** A finished run, with the exact version of each file we need from it. */
export interface ForecastRun {
  model: OpenMeteoModel;
  /** Folder in the bucket, with a slash at the end. */
  folder: string;
  timeUnixS: number;
  validTimesUnixS: number[];
  /** By variable name in the bucket. */
  files: Map<string, FileVersion>;
}

export interface CompleteRuns {
  /** Newest first. */
  runs: ForecastRun[];
  /** One sentence for each newer or in-between run that was passed over. */
  notices: string[];
}

export interface HourRange {
  firstHour: number;
  lastHour: number;
}

export type StoredUnit = 'm/s' | '°' | 'm' | 's' | '%';
type Integers = Int16Array<ArrayBuffer>;

const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 24 * SECONDS_PER_HOUR;
const DAYS_TO_LOOK_BACK = 7;
const READS_BEFORE_GIVING_UP = 3;
/** For each variable. Enough to keep all connections busy without holding a whole ocean. */
const ROWS_AT_ONCE = 32;
/** Whole degrees are all the bucket has today. Tenths leave room and still fit in 16 bits. */
const DIRECTION_STEPS_PER_DEGREE = 10;
const NO_DIRECTION = -1;

/**
 * The newest complete runs of a model that started before `nowUnixS`, up to this many. At least
 * one, or it throws. An older time finds the runs of back then.
 */
export async function findCompleteRuns(
  model: OpenMeteoModel,
  count: number,
  nowUnixS: number,
): Promise<CompleteRuns> {
  const runs: ForecastRun[] = [];
  const passedOver: number[] = [];
  const notices: string[] = [];
  for (let daysBack = 0; daysBack <= DAYS_TO_LOOK_BACK; daysBack++) {
    const day = dayFolder(nowUnixS - daysBack * SECONDS_PER_DAY);
    const folders = await openMeteoBucket.listFolders(`data_run/${model.folder}/${day}/`);
    const started = folders.filter((folder) => runTimeOfFolder(folder) <= nowUnixS);
    for (const folder of started.sort().reverse()) {
      const run = await findRun(model, folder);
      if (run === null) {
        passedOver.push(runTimeOfFolder(folder));
        continue;
      }
      if (runs.length === 0) {
        notices.push(...oldRunNotice(model.name, run.timeUnixS, nowUnixS, model.oldAfterHours));
      }
      runs.push(run);
      for (const time of passedOver.splice(0)) {
        notices.push(
          `${model.name} run from ${clockTime(time)} is not complete. Using ${clockTimeSeenFrom(time, run.timeUnixS)}.`,
        );
      }
      if (runs.length === count) return { runs, notices };
    }
  }
  if (runs.length > 0) return { runs, notices };
  throw new Error(
    `There is no complete ${model.name} run from the last ${DAYS_TO_LOOK_BACK} days.`,
  );
}

/**
 * Reads an area for a range of forecast hours and packs it into a file for the engine.
 * Null if the model has nothing in this area.
 */
export async function readModelFile(
  run: ForecastRun,
  box: LatLonBox,
  hours: HourRange,
): Promise<Uint8Array<ArrayBuffer> | null> {
  let current: ForecastRun | null = run;
  for (let read = 1; current && read <= READS_BEFORE_GIVING_UP; read++) {
    try {
      return await readFileOnce(current, box, hours);
    } catch (error) {
      if (!(error instanceof FileChangedError)) throw error;
    }
    current = await findRun(run.model, run.folder);
  }
  throw new Error(`${runLabel(run)} is being uploaded again. Try again in a few minutes.`);
}

/** The run that started at this time, or null if it is not there or not complete. */
export function findRunAt(model: OpenMeteoModel, timeUnixS: number): Promise<ForecastRun | null> {
  const hourUtc = String(new Date(timeUnixS * 1000).getUTCHours()).padStart(2, '0');
  return findRun(model, `data_run/${model.folder}/${dayFolder(timeUnixS)}/${hourUtc}00Z/`);
}

/** The run in this folder, or null if it is not complete. */
async function findRun(model: OpenMeteoModel, folder: string): Promise<ForecastRun | null> {
  const names = variableNames(model);
  const [meta, ...files] = await Promise.all([
    openMeteoBucket.readTextFile(`${folder}meta.json`),
    ...names.map((name) => openMeteoBucket.findFile(`${folder}${name}.om`)),
  ]);
  // meta.json is written last. A file newer than it belongs to an upload that is still going on.
  if (!meta || !files.every((file) => file && file.modifiedUnixMs <= meta.modifiedUnixMs)) {
    return null;
  }
  const timeUnixS = runTimeOfFolder(folder);
  const validTimesUnixS = readValidTimes(meta.text, folder);
  const runHourUtc = new Date(timeUnixS * 1000).getUTCHours();
  const expected = expectedHours(model, runHourUtc).map(
    (hour) => timeUnixS + hour * SECONDS_PER_HOUR,
  );
  if (!sameNumbers(validTimesUnixS, expected)) return null;

  const versions = new Map(names.flatMap((name, i) => (files[i] ? [[name, files[i]]] : [])));
  return { model, folder, timeUnixS, validTimesUnixS, files: versions };
}

function variableNames({ variables, gust }: OpenMeteoModel): string[] {
  return gust === undefined ? variables.names : [...variables.names, gust];
}

function readValidTimes(metaJson: string, folder: string): number[] {
  const meta: unknown = JSON.parse(metaJson);
  if (typeof meta === 'object' && meta !== null && 'valid_times' in meta) {
    const times = meta.valid_times;
    if (Array.isArray(times)) return times.map((time) => Date.parse(String(time)) / 1000);
  }
  throw new Error(`The file ${folder}meta.json does not list its forecast hours.`);
}

async function readFileOnce(
  run: ForecastRun,
  box: LatLonBox,
  hours: HourRange,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const { model } = run;
  const validTimesUnixS = selectTimes(run, hours);
  const grid = cropGrid(model, box);

  return packWindFile({
    model: model.name,
    source: openMeteoBucket.url(run.folder),
    runTimeUnixS: run.timeUnixS,
    modelLastTimeUnixS: lastTime(run),
    validTimesUnixS,
    windAxes: model.windAxes,
    grid,
    variables: await readVariables(run, grid, validTimesUnixS),
  });
}

/** From the last hour at or before `firstHour` to the first one at or after `lastHour`. */
function selectTimes(run: ForecastRun, { firstHour, lastHour }: HourRange): number[] {
  if (firstHour > lastHour) {
    throw new Error(`The first hour (${firstHour}) is after the last hour (${lastHour}).`);
  }
  const hours = run.validTimesUnixS.map((time) => (time - run.timeUnixS) / SECONDS_PER_HOUR);
  const end = hours.findIndex((hour) => hour >= lastHour);
  if (end === -1) {
    throw new Error(
      `${runLabel(run)} ends at hour ${Math.max(...hours)}, but hour ${lastHour} was asked for.`,
    );
  }
  const start = Math.max(
    0,
    hours.findLastIndex((hour) => hour <= firstHour),
  );
  return run.validTimesUnixS.slice(start, end + 1);
}

/** How many numbers this would load. Stored in the bucket, each takes about 0.7 bytes. */
export function countValues(run: ForecastRun, box: LatLonBox, hours: HourRange): number {
  const cells = countCells(cropGrid(run.model, box));
  return cells * selectTimes(run, hours).length * variableNames(run.model).length;
}

async function readVariables(
  run: ForecastRun,
  grid: CroppedGrid,
  validTimesUnixS: number[],
): Promise<FileVariable[]> {
  const { variables, gust, leastGustFactor, correctsHabits } = run.model;
  const hoursAhead = validTimesUnixS.map((time) => (time - run.timeUnixS) / SECONDS_PER_HOUR);
  const stop = new AbortController();
  const read = (name: string, unit: StoredUnit) =>
    readVariable(run, name, unit, grid, validTimesUnixS, stop);
  switch (variables.kind) {
    case 'wind_u_v':
    case 'wind_speed_direction': {
      const isTurned = variables.kind === 'wind_speed_direction';
      const [first, second] = variables.names;
      const [windU, windV, gusts] = await settle(
        [
          read(first, 'm/s'),
          read(second, isTurned ? '°' : 'm/s'),
          gust === undefined ? null : read(gust, 'm/s'),
        ],
        stop,
      );
      if (isTurned) turnIntoUV(windU, windV);
      // Before the gusts are raised, so that they fit the wind that the boat is sailed in.
      if (correctsHabits && grid.kind === 'lambert') {
        correctHabits(windU, windV, grid, hoursAhead);
      }
      if (gusts && leastGustFactor) raiseGusts(gusts, windU, windV, leastGustFactor);
      return [
        fileVariable('wind_u', 'm/s', windU),
        fileVariable('wind_v', 'm/s', windV),
        ...(gusts ? [fileVariable('gust', 'm/s', gusts)] : []),
      ];
    }
    case 'current': {
      const [u, v] = variables.names;
      const [currentU, currentV] = await settle([read(u, 'm/s'), read(v, 'm/s')], stop);
      return [
        fileVariable('current_u', 'm/s', currentU),
        fileVariable('current_v', 'm/s', currentV),
      ];
    }
    case 'waves': {
      const [height, period, direction] = variables.names;
      const [heights, periods, directions] = await settle(
        [read(height, 'm'), read(period, 's'), read(direction, '°')],
        stop,
      );
      const easts = heights.slice();
      turnIntoUV(easts, directions);
      return [
        fileVariable('wave_height', 'm', heights),
        fileVariable('wave_period', 's', periods),
        fileVariable('wave_east', 'm', easts),
        fileVariable('wave_north', 'm', directions),
      ];
    }
  }
}

/**
 * Waits until all reads have ended. The first one that fails stops the others, and its error
 * is the one that is thrown.
 */
export async function settle<T extends readonly unknown[] | []>(
  reads: T,
  stop: AbortController,
): Promise<{ -readonly [P in keyof T]: Awaited<T[P]> }> {
  const endings = reads.map((read) =>
    Promise.resolve(read).catch((error: unknown) => {
      stop.abort(error);
    }),
  );
  await Promise.all(endings);
  stop.signal.throwIfAborted();
  return Promise.all(reads);
}

/**
 * Writes u over the speeds and v over the directions, to save memory. Waves work like wind,
 * with a height instead of a speed.
 */
function turnIntoUV(speeds: Integers, directions: Integers): void {
  speeds.forEach((speed, i) => {
    const direction = directions[i] ?? NO_DIRECTION;
    const directionDeg = direction === NO_DIRECTION ? NaN : direction / DIRECTION_STEPS_PER_DEGREE;
    const [u, v] = toWindUV(fromFileInteger(speed), directionDeg);
    speeds[i] = toFileInteger(u);
    directions[i] = toFileInteger(v);
  });
}

/** A gust that is missing stays missing, so that a limit for gusts is not called checked. */
function raiseGusts(gusts: Integers, windU: Integers, windV: Integers, factor: number): void {
  gusts.forEach((gust, i) => {
    const wind = Math.hypot(
      fromFileInteger(windU[i] ?? MISSING),
      fromFileInteger(windV[i] ?? MISSING),
    );
    if (gust !== MISSING && !Number.isNaN(wind))
      gusts[i] = Math.max(gust, toFileInteger(factor * wind));
  });
}

/** Direction is where the wind or the waves come from. The u and v parts say where they go. */
export function toWindUV(speed: number, directionDeg: number): [u: number, v: number] {
  const directionRad = (directionDeg * Math.PI) / 180;
  return [-speed * Math.sin(directionRad), -speed * Math.cos(directionRad)];
}

function toDirectionInteger(directionDeg: number): number {
  if (Number.isNaN(directionDeg)) return NO_DIRECTION;
  if (directionDeg < 0 || directionDeg > 360) {
    throw new Error(`The model has an impossible direction of ${directionDeg} degrees.`);
  }
  return Math.round(directionDeg * DIRECTION_STEPS_PER_DEGREE);
}

/** Reads one variable, ordered by time and then by grid point. */
async function readVariable(
  run: ForecastRun,
  name: string,
  unit: StoredUnit,
  grid: CroppedGrid,
  validTimesUnixS: number[],
  stop: AbortController,
): Promise<Integers> {
  const version = run.files.get(name);
  if (version === undefined) throw new Error(`${runLabel(run)} has no file for ${name}.`);
  const file = new RemoteOmFile(version, stop.signal);
  const reader = await OmFileReader.create(file);
  try {
    await checkUnit(reader, name, unit);
    const storedTimes = await readStoredTimes(reader, name);
    checkShape(run.model, name, reader, storedTimes.length);
    const steps = matchTimes(run, name, storedTimes, validTimesUnixS);
    const toInteger = unit === '°' ? toDirectionInteger : toFileInteger;
    const cells = countCells(grid);
    const integers = new Int16Array(cells * validTimesUnixS.length).fill(toInteger(NaN));
    const everyCells = run.model.thinning?.everyCells ?? 1;
    const pieces = listArrayPieces(grid).values();
    const readPieces = async () => {
      for (const piece of pieces) {
        const values = await readPiece(reader, piece, everyCells, steps);
        copyPiece(values, piece, everyCells, steps, cells, integers, toInteger);
      }
    };
    // The reader must not be disposed while any of these still use it.
    await settle(Array.from({ length: ROWS_AT_ONCE }, readPieces), stop);
    return integers;
  } finally {
    reader.dispose();
    await file.close();
  }
}

export async function checkUnit(
  reader: OmFileReader,
  name: string,
  expected: StoredUnit,
): Promise<void> {
  const child = await reader.getChildByName('unit');
  const unit = child?.readScalar<string>(OmDataType.String);
  child?.dispose();
  if (unit !== expected) {
    throw new Error(`${name} is in ${unit ?? 'an unknown unit'}, but ${expected} was expected.`);
  }
}

export async function readStoredTimes(reader: OmFileReader, name: string): Promise<number[]> {
  const child = await reader.getChildByName('time');
  if (child === null) throw new Error(`The file for ${name} does not list its times.`);
  try {
    const ranges = child.getDimensions().map((end) => ({ start: 0, end }));
    return Array.from(await child.read({ type: OmDataType.Int64Array, ranges }), Number);
  } finally {
    child.dispose();
  }
}

export function checkShape(
  model: Pick<OpenMeteoModel, 'name' | 'grid' | 'thinning'>,
  variable: string,
  reader: OmFileReader,
  timeCount: number,
): void {
  const stored = reader.getDimensions();
  const { grid, thinning } = model;
  const shape = thinning ? [thinning.storedRows, thinning.storedColumns] : storedShape(grid);
  const expected = [...shape, timeCount];
  if (!sameNumbers(stored, expected)) {
    throw new Error(
      `${model.name} ${variable} has the shape ${stored.join(' x ')} instead of ${expected.join(' x ')}. ` +
        'The model grid may have changed.',
    );
  }
}

interface TimeStep {
  /** Position of the hour in the stored file. */
  stored: number;
  /** Position of the hour in the wind file. */
  wanted: number;
}

/**
 * Pairs the hours by their time, never by their position. ECMWF gusts have no value for the
 * hour the run starts, so their first value belongs to hour 1. No other hour may be missing,
 * unless the model is known to have no gusts then.
 */
function matchTimes(
  run: ForecastRun,
  name: string,
  storedTimesUnixS: number[],
  wantedTimesUnixS: number[],
): TimeStep[] {
  return wantedTimesUnixS.flatMap((time, wanted) => {
    const stored = storedTimesUnixS.indexOf(time);
    if (stored >= 0) return [{ stored, wanted }];
    const hour = (time - run.timeUnixS) / SECONDS_PER_HOUR;
    const { gust, gustGap } = run.model;
    const isInGap = gustGap && hour > gustGap.fromHour && hour < gustGap.untilHour;
    if (name === gust && (hour === 0 || isInGap)) return [];
    throw new Error(`${runLabel(run)} has no ${name} for hour ${hour}.`);
  });
}

/** All hours of the piece from the first to the last step, for one point after the other. */
function readPiece(
  reader: OmFileReader,
  { row, firstColumn, columns }: ArrayPiece,
  everyCells: number,
  steps: TimeStep[],
): Promise<Float32Array> {
  const [first, last] = [steps.at(0), steps.at(-1)];
  if (!first || !last) return Promise.resolve(new Float32Array());
  return reader.read({
    type: OmDataType.FloatArray,
    ranges: [
      { start: row * everyCells, end: row * everyCells + 1 },
      {
        start: firstColumn * everyCells,
        end: (firstColumn + columns - 1) * everyCells + 1,
      },
      { start: first.stored, end: last.stored + 1 },
    ],
  });
}

function copyPiece(
  values: Float32Array,
  { firstCell, columns }: ArrayPiece,
  everyCells: number,
  steps: TimeStep[],
  cellsPerHour: number,
  integers: Integers,
  toInteger: (value: number) => number,
): void {
  const valuesPerPoint = values.length / ((columns - 1) * everyCells + 1);
  const firstStored = steps[0]?.stored ?? 0;
  for (const { stored, wanted } of steps) {
    for (let column = 0; column < columns; column++) {
      const value = values[column * everyCells * valuesPerPoint + stored - firstStored] ?? NaN;
      integers[wanted * cellsPerHour + firstCell + column] = toInteger(value);
    }
  }
}

function lastTime(run: ForecastRun): number {
  return Math.max(...run.validTimesUnixS);
}

function sameNumbers(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

export function dayFolder(timeUnixS: number): string {
  return new Date(timeUnixS * 1000).toISOString().slice(0, 10).replaceAll('-', '/');
}

/** Run folders end in a date and a time, such as 2026/12/30/1200Z/. */
export function runTimeOfFolder(folder: string): number {
  const parts = /(\d{4})\/(\d\d)\/(\d\d)\/(\d\d)(\d\d)Z\/$/.exec(folder);
  if (parts === null) throw new Error(`The weather folder ${folder} has an unknown name.`);
  const [, year, month, day, hour, minute] = parts;
  return Date.parse(`${year}-${month}-${day}T${hour}:${minute}:00Z`) / 1000;
}

function clockTime(timeUnixS: number): string {
  return new Date(timeUnixS * 1000).toISOString().slice(11, 16);
}

/** With the date if it is another day, so that a day old run cannot pass for a fresh one. */
function clockTimeSeenFrom(otherTimeUnixS: number, timeUnixS: number): string {
  if (dayFolder(otherTimeUnixS) === dayFolder(timeUnixS)) return clockTime(timeUnixS);
  const date = new Date(timeUnixS * 1000).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return `${clockTime(timeUnixS)} on ${date}`;
}

function runLabel(run: ForecastRun): string {
  return `${run.model.name} run from ${clockTime(run.timeUnixS)}`;
}
