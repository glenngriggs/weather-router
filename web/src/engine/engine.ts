/** The one way the interface talks to the routing engine. The work happens in a web worker. */

import type { WindGrid } from '../chart/windGrid';
import type { Position } from '../position';
import type { DepthReport, DepthRequest } from '../depth/checkDepths';
import type { LoadedEnsemble } from '../ensemble/ensembleWind';
import type { LeastDepth } from '../land/landFolder';
import type { LoadedWind, TimeSpan, WindChoice } from '../weather/bestWind';
import type { LatLonBox } from '../weather/cropping';
import type { WideWindRequest } from '../weather/wideWind';

/** What the engine needs to know about a trip. The Rust side of it is web/engine/src/lib.rs. */
export interface Trip {
  start: Position;
  finish: Position;
  departureUnixS: number;
  limits: Limits;
  /** How fast this crew sails, compared with the table of the boat. From 0.3 to 1.5, 1 if left out. */
  performanceFactor?: number;
  /** All wind of the forecast is taken this many times as strong, for limits too. 1 if left out. */
  windFactor?: number;
  /** Left out, the boat has no engine. */
  motoring?: Motoring | null;
}

/**
 * Where the boat would sail slower than `belowKn` towards the finish, or towards the next corner of
 * the way around land, it motors straight ahead at `speedKn`.
 */
export interface Motoring {
  belowKn: number;
  /** At least `belowKn`. */
  speedKn: number;
}

/** What goes into `Engine.find_route` as JSON. An `EngineRouteAnswer` comes out. */
export interface EngineRouteRequest extends Trip {
  /** In the order in which the boat passes them. */
  marks?: Mark[];
  /** The route stays within this distance of a track, such as one that was found before. At least 0.5. */
  band?: { track: Position[]; distanceNm: number } | null;
  /** More than twice as fast, and the route takes about half a percent longer. */
  isQuick?: boolean;
}

export interface Mark extends Position {
  /** The side of the boat on which it leaves the mark. Without one it only has to get there. */
  side?: 'port' | 'starboard' | null;
}

export interface EngineRouteAnswer {
  finishUnixS: number;
  /** When the search expected to finish. It has to agree with the time above. */
  searchedFinishUnixS: number;
  track: TrackPoint[];
  brokenLimits: BrokenLimit[];
  uncheckedLimits: UncheckedLimit[];
  /** Where the track still touches land or a closed area. Empty if all is well. */
  touches: Position[];
  /** For each mark, the index of the track point at which the boat has passed it. */
  markPoints: number[];
  /** The indices of the marks that the track still leaves on the wrong side. Empty if all is well. */
  wrongSideMarks: number[];
  /** Null if the boat has sails for all headings on the route, which is nearly always. */
  withoutSails: WithoutSails | null;
  summary: Summary;
}

export interface Summary {
  /** Over the ground. */
  sailedNm: number;
  strongestWindKn: number;
  /** Null if the forecast has none on the way. */
  strongestGustKn: number | null;
  highestWavesM: number | null;
  /** From 0 to 1: the part of the time in which the boat sails within 60 degrees of the wind. */
  upwindShare: number;
  motoringHours: number;
}

/**
 * What goes into `Engine.reach_area` as JSON. An `AreaAnswer` comes out. For a day sail the start
 * is also the finish.
 */
export interface AreaRequest extends Trip {
  latestFinishUnixS: number;
}

export interface AreaAnswer {
  /** The one asked for, or the end of the forecast if that is sooner. */
  latestFinishUnixS: number;
  /** The side of each square cell. */
  cellNm: number;
  /** All places the boat can go to and still finish in time. The position is the middle. */
  cells: AreaCell[];
}

export interface AreaCell extends Position {
  earliestArrivalUnixS: number;
  /** How long the boat can wait here and still finish in time. */
  spareS: number;
}

/** A limit that is null never stops the boat. */
export interface Limits {
  windKn: number | null;
  /** Compared with the gust, or with the wind where that is stronger. */
  gustKn: number | null;
  waveHeightM: number | null;
  windOnTheBowKn: number | null;
  wavesOnTheBowM: number | null;
  wavesFromBehindM: number | null;
}

export type Limit =
  'wind' | 'gust' | 'waveHeight' | 'windOnTheBow' | 'wavesOnTheBow' | 'wavesFromBehind';

/**
 * Where the wind is strongest on a heading for which the boat has no sails that it can carry. The
 * route only goes there if there is no other way, and its speed there is a guess.
 */
export interface WithoutSails extends Position {
  timeUnixS: number;
  windKn: number;
  /** When the boat first is on such a heading. */
  firstTimeUnixS: number;
}

/** Where a route is furthest past a limit, because no route was found that keeps it. */
export interface BrokenLimit extends Position {
  limit: Limit;
  timeUnixS: number;
  /** The worst on the whole route, at the place and time above. */
  value: number;
  allowed: number;
  /** When the route first goes past the limit. */
  firstTimeUnixS: number;
}

/** The first place where the forecast has no gust or no waves to compare with a limit. */
export interface UncheckedLimit extends Position {
  limit: Limit;
  timeUnixS: number;
}

export interface TrackPoint extends Position {
  timeUnixS: number;
  headingDeg: number;
  speedKn: number;
  /** The engine runs from here to the next point. */
  isMotoring: boolean;
  /**
   * The sails that are up, or that were before the engine started, such as "main and jib". Null if
   * the boat has no list of them.
   */
  sails: string | null;
  windKn: number;
  windFromDeg: number;
  gustKn: number | null;
  /** Null where the current is not known. The boat is then sailed without one. */
  current: { speedKn: number; toDeg: number } | null;
  waves: { heightM: number; periodS: number; fromDeg: number } | null;
}

/** What a worker does, by name. Each worker does one thing at a time. */
export interface WorkerCalls {
  loadCourse: Call<CourseRequest, CourseWeather>;
  loadWind: Call<WindRequest, LoadedWind>;
  /** Looks up the size of the ensemble without loading it. */
  offerEnsemble: Call<EnsembleSearch, EnsembleSize>;
  loadEnsemble: Call<Pick<EnsembleSize, 'area' | 'span'>, LoadedEnsemble>;
  /** Makes the engine that the calls below use. Answers with the bytes of memory it takes. */
  prepareEngine: Call<EngineSetup, number>;
  replaceWind: Call<WeatherFiles, number>;
  /** One result for each request, in order. The search time is for all of them. */
  findRoutes: Call<EngineWork<EngineRouteRequest>, EngineResult<TimedRouteAnswer>[]>;
  sketchRoutes: Call<EngineWork<EngineRouteRequest>, EngineResult<RouteSketch>[]>;
  findAreas: Call<EngineWork<AreaRequest>, EngineResult<AreaAnswer>[]>;
  clearCourse: Call<ClearCourseRequest, number[]>;
  /** For the chart. */
  makeWindGrid: Call<{ files: WeatherFiles; box: LatLonBox; span: TimeSpan }, WindGrid>;
  loadWideWind: Call<WideWindRequest, WindGrid | null>;
  /** One report for each route. */
  checkDepths: Call<DepthRequest, DepthReport[]>;
}

export interface ClearCourseRequest {
  track: TrackPoint[];
  /** Track points between which the boat is to sail straight, from the first to the last one. */
  corners: number[];
  closedAreas: Position[][];
  leastDepth: LeastDepth;
}

interface Call<Input, Answer> {
  input: Input;
  answer: Answer;
}

export type CallName = keyof WorkerCalls;

/** Files of one kind, best model first. */
export type WeatherFiles = Uint8Array<ArrayBuffer>[];

export interface CourseRequest extends WindChoice {
  /** Start, marks and finish. */
  points: Mark[];
  firstDepartureUnixS: number;
  lastDepartureUnixS: number;
  /** Set for a day sail, which has only a start and stays within this distance of it. */
  daySail: { untilUnixS: number; reachNm: number } | null;
  leastDepth: LeastDepth;
}

/** All that is loaded for a course. */
export interface CourseWeather {
  /** With the water that is shallower than the least depth. */
  landTiles: WeatherFiles;
  leastDepth: LeastDepth;
  area: LatLonBox;
  /** A short way over water past all marks. */
  way: Position[];
  span: TimeSpan;
  wind: LoadedWind;
  current: LoadedWind;
  waves: LoadedWind;
}

export interface WindRequest extends WindChoice {
  area: LatLonBox;
  span: TimeSpan;
  /** Only runs that started before this time count. */
  beforeUnixS: number;
}

export interface EnsembleSearch {
  area: LatLonBox;
  /** Used if the whole area is a large download. */
  nearArea: LatLonBox;
  span: TimeSpan;
}

export interface EnsembleSize {
  area: LatLonBox;
  span: TimeSpan;
  downloadBytes: number;
  runTimeUnixS: number;
  notices: string[];
}

export interface EngineSetup {
  landTiles: WeatherFiles;
  leastDepth: LeastDepth;
  area: LatLonBox;
  wind: WeatherFiles;
  current: WeatherFiles;
  waves: WeatherFiles;
  boatJson: string;
}

export interface EngineWork<Request> {
  closedAreas: Position[][];
  requests: Request[];
}

export type EngineResult<Answer> =
  | { answer: Answer; problem: null }
  | {
      /** Why there is none, in a sentence for the sailor. */
      problem: string;
    };

export interface TimedRouteAnswer extends EngineRouteAnswer {
  /** Time spent on the search itself. */
  searchMs: number;
}

/** A route without the weather along it, for tables and ensembles with many of them. */
export interface RouteSketch extends Omit<EngineRouteAnswer, 'track'> {
  /** Few enough points to compare and draw it. */
  line: Position[];
  averages: Averages;
}

/** Over the time of the whole route. */
export interface Averages {
  windKn: number;
  /** How much the current adds to the speed over the ground. Below zero it holds the boat back. */
  currentHelpKn: number;
}

/** What a page or a worker can do while it waits. */
export interface Work {
  onProgress?: ((progress: Progress) => void) | undefined;
  signal?: AbortSignal | undefined;
}

export interface Progress {
  text: string;
  /** From 0 to 1. Null while nobody can tell. */
  share: number | null;
}

export interface WorkerRequest<Name extends CallName = CallName> {
  name: Name;
  input: WorkerCalls[Name]['input'];
}

export type WorkerMessage<Name extends CallName = CallName> =
  | { kind: 'progress'; progress: Progress }
  | { kind: 'answer'; answer: WorkerCalls[Name]['answer'] }
  | { kind: 'error'; text: string };

export class RouterWorker {
  readonly #worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

  /** After an error, or after a stop, the worker is of no more use. */
  async call<Name extends CallName>(
    name: Name,
    input: WorkerCalls[Name]['input'],
    { onProgress, signal }: Work = {},
  ): Promise<WorkerCalls[Name]['answer']> {
    const answer = new Promise<WorkerCalls[Name]['answer']>((resolve, reject) => {
      this.#worker.onmessage = ({ data }: MessageEvent<WorkerMessage<Name>>) => {
        if (data.kind === 'progress') onProgress?.(data.progress);
        if (data.kind === 'answer') resolve(data.answer);
        if (data.kind === 'error') reject(new Error(data.text));
      };
      this.#worker.onerror = (event) => {
        // There is no message if the script itself did not load.
        const reason = event.message || 'it could not be loaded. Reload the page.';
        reject(new Error(`The router stopped: ${reason}`));
      };
      this.#worker.postMessage({ name, input } satisfies WorkerRequest<Name>);
    });
    try {
      return await unlessStopped(answer, signal);
    } catch (error) {
      this.close();
      throw error;
    }
  }

  close(): void {
    this.#worker.terminate();
  }
}

/** Waits for a promise, but only until the signal says to stop. */
export async function unlessStopped<T>(waiting: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return waiting;
  const isOver = new AbortController();
  const stopped = new Promise<never>((_, reject) => {
    const stop = () => {
      reject(signal.reason as Error);
    };
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { signal: isOver.signal });
  });
  try {
    return await Promise.race([stopped, waiting]);
  } finally {
    isOver.abort();
  }
}

/** Does one thing in a worker of its own, and gives its memory back. */
export async function callOnce<Name extends CallName>(
  name: Name,
  input: WorkerCalls[Name]['input'],
  work?: Work,
): Promise<WorkerCalls[Name]['answer']> {
  const worker = new RouterWorker();
  try {
    return await worker.call(name, input, work);
  } finally {
    worker.close();
  }
}
