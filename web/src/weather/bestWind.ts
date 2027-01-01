/** Loads the wind for a passage: each model where it is strongest. */

import { canCropGrid, holdsBox, type LatLonBox } from './cropping';
import {
  CORRECTED_HRRR,
  ECMWF,
  ECMWF_OCEAN,
  GFS,
  HRRR,
  RRFS,
  RRFS_13_KM,
  type OpenMeteoModel,
} from './openMeteoModels';
import { countValues, findCompleteRuns, readModelFile, type ForecastRun } from './openMeteoReader';

export interface LoadedWind {
  /** Best model first, the way the engine wants them. */
  files: Uint8Array<ArrayBuffer>[];
  runs: { model: string; timeUnixS: number }[];
  /** What the sailor should know, such as an older run being used. */
  notices: string[];
}

export interface TimeSpan {
  fromUnixS: number;
  untilUnixS: number;
}

/** The best model for each place and hour, or one model alone. */
export type WindSource = 'best' | 'HRRR' | 'RRFS' | 'ECMWF' | 'GFS';

const SECONDS_PER_HOUR = 3600;
/**
 * Every other HRRR run stops after 18 hours, and two ECMWF runs a day stop after 6 days. One
 * of the newest two always goes the full length.
 */
const RUNS_TO_CHOOSE_FROM = 2;

/** About 40 MB from the bucket, and 400 MB of memory while it is packed. */
const MOST_VALUES_PER_MODEL = 60_000_000;

/** Which wind a question is asked for. */
export interface WindChoice {
  windSource: WindSource;
  /** Takes the steady habits of HRRR out of its wind, see habits.ts. */
  correctsHabits: boolean;
}

/** Takes the newest runs that started before `nowUnixS`. */
export async function loadWind(
  { windSource, correctsHabits }: WindChoice,
  box: LatLonBox,
  span: TimeSpan,
  nowUnixS: number,
): Promise<LoadedWind> {
  const { done: loaded, failures } = await waitForAll(
    modelsFor(windSource, box).map((models) => {
      const wanted = models.map((one) => (one === HRRR && correctsHabits ? CORRECTED_HRRR : one));
      return loadFirstThatFits(wanted, box, span, nowUnixS);
    }),
  );
  const files = loaded.flatMap(({ file }) => (file ? [file] : []));
  if (files.length === 0) {
    throw new Error(failures.at(-1) ?? 'No forecast covers this area at that time.');
  }
  const names = files.map(({ run }) => run.model.name);
  return {
    files: files.map(({ bytes }) => bytes),
    runs: files.map(({ run }) => ({ model: run.model.name, timeUnixS: run.timeUnixS })),
    notices: [
      // HRRR and RRFS have the same one.
      ...new Set(loaded.flatMap(({ notices }) => notices)),
      ...failures,
      ...(failures.length > 0 ? [`The wind comes from ${names.join(' and ')} instead.`] : []),
    ],
  };
}

/** Puts the name of what is missing before the reason. */
export async function orNameIt<T>(name: string, loading: Promise<T>): Promise<T> {
  try {
    return await loading;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${name} could not be loaded. ${reason}`, { cause: error });
  }
}

/** One source that fails must not stop the others, but its reason has to be told. */
export async function waitForAll<T>(
  loads: Promise<T>[],
): Promise<{ done: T[]; failures: string[] }> {
  const results = await Promise.allSettled(loads);
  return {
    done: results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : [])),
    failures: results.flatMap((result) => (result.status === 'rejected' ? [reasonOf(result)] : [])),
  };
}

interface ModelLoad {
  /** Null if the model has nothing for this passage. */
  file: { run: ForecastRun; bytes: Uint8Array<ArrayBuffer> } | null;
  notices: string[];
}

/** Takes the first model that is small enough for a browser. */
export function loadFirstThatFits(
  models: OpenMeteoModel[],
  box: LatLonBox,
  span: TimeSpan,
  nowUnixS: number,
): Promise<ModelLoad> {
  return orNameIt(models[0]?.name ?? '', loadFirst(models, box, span, nowUnixS));
}

async function loadFirst(
  models: OpenMeteoModel[],
  box: LatLonBox,
  span: TimeSpan,
  nowUnixS: number,
): Promise<ModelLoad> {
  for (const model of models) {
    const { run, notices } = await chooseRun(model, span, nowUnixS);
    if (run === null) return { file: null, notices };
    const hours = hoursOf(run, span);
    if (countValues(run, box, hours) > MOST_VALUES_PER_MODEL) continue;
    const bytes = await readModelFile(run, box, hours);
    if (bytes === null) return { file: null, notices: [] };
    return { file: { run, bytes }, notices: [...notices, ...(model.notice ? [model.notice] : [])] };
  }
  throw new Error('This area is too large.');
}

export async function chooseRun(model: OpenMeteoModel, span: TimeSpan, nowUnixS: number) {
  const { runs, notices } = await findCompleteRuns(model, RUNS_TO_CHOOSE_FROM, nowUnixS);
  return { run: longestRun(runs, span), notices };
}

/** Best model first. Each entry lists the same model from fine to coarse. */
export function modelsFor(source: WindSource, box: LatLonBox): OpenMeteoModel[][] {
  switch (source) {
    case 'best': {
      const regional = [HRRR, rrfsFor(box)].filter((model) => canCropGrid(model, box));
      return [...regional.map((model) => [model]), [ECMWF, ECMWF_OCEAN]];
    }
    case 'HRRR':
      return [[HRRR]];
    case 'RRFS':
      return [[rrfsFor(box)]];
    case 'ECMWF':
      return [[ECMWF, ECMWF_OCEAN]];
    case 'GFS':
      return [[GFS]];
  }
}

/** The coarser grid reaches further. */
export function rrfsFor(box: LatLonBox): OpenMeteoModel {
  return holdsBox(RRFS, box) ? RRFS : RRFS_13_KM;
}

function reasonOf({ reason }: PromiseRejectedResult): string {
  return reason instanceof Error ? reason.message : String(reason);
}

/** The run that reaches furthest into the passage. Of two that both cover it, the newer one. */
export function longestRun<Run extends Pick<ForecastRun, 'validTimesUnixS'>>(
  runs: Run[],
  { fromUnixS, untilUnixS }: TimeSpan,
): Run | null {
  let best: Run | null = null;
  let bestEndUnixS = fromUnixS;
  for (const run of runs) {
    const [firstUnixS = Infinity] = run.validTimesUnixS;
    const endUnixS = Math.min(lastTimeUnixS(run), untilUnixS);
    if (firstUnixS <= fromUnixS && endUnixS > bestEndUnixS) {
      best = run;
      bestEndUnixS = endUnixS;
    }
  }
  return best;
}

function hoursOf(run: ForecastRun, { fromUnixS, untilUnixS }: TimeSpan) {
  const hourOf = (timeUnixS: number) => (timeUnixS - run.timeUnixS) / SECONDS_PER_HOUR;
  return {
    firstHour: hourOf(fromUnixS),
    lastHour: hourOf(Math.min(untilUnixS, lastTimeUnixS(run))),
  };
}

export function lastTimeUnixS({ validTimesUnixS }: Pick<ForecastRun, 'validTimesUnixS'>): number {
  return validTimesUnixS.at(-1) ?? -Infinity;
}
