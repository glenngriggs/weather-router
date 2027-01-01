/** Keeps the weather of one course, so that every question about it uses the same. */

import {
  callOnce,
  unlessStopped,
  type CourseRequest,
  type CourseWeather,
  type Mark,
  type Work,
} from '../engine/engine';
import type { LeastDepth } from '../land/landFolder';
import { chooseRun, modelsFor, type WindChoice } from '../weather/bestWind';
import type { ModelRun } from './plan';

const SECONDS_PER_HOUR = 3600;
/** HRRR has a new run every hour, and it is ready about an hour after it starts. */
const LOOK_FOR_RUNS_EVERY_MS = 10 * 60 * 1000;

export interface Trips extends WindChoice {
  points: Mark[];
  firstDepartureUnixS: number;
  lastDepartureUnixS: number;
  daySail?: CourseRequest['daySail'];
  leastDepth: LeastDepth;
}

interface Loaded {
  request: CourseRequest;
  weather: Promise<CourseWeather>;
  stop: AbortController;
}

export class CourseCache {
  #loaded: Loaded | null = null;

  /**
   * Loads only if another course, another time or another wind is asked for. Whoever stops waiting
   * does not stop the loading, because the next question is likely about the same course.
   */
  async get(trips: Trips, { onProgress, signal }: Work = {}): Promise<CourseWeather> {
    const request = toRequest(trips);
    if (!this.#loaded || !covers(this.#loaded.request, request)) {
      this.#loaded?.stop.abort(new Error('Another course was asked for.'));
      this.#loaded = this.#load(request);
    }
    const { weather } = this.#loaded;
    onProgress?.({ text: 'Loading weather and coastline', share: null });
    return unlessStopped(weather, signal);
  }

  #load(request: CourseRequest): Loaded {
    const stop = new AbortController();
    const weather = callOnce('loadCourse', request, { signal: stop.signal });
    const loaded = { request, weather, stop };
    weather.catch(() => {
      // What failed must not be the answer to the next question too.
      if (this.#loaded === loaded) this.#loaded = null;
    });
    return loaded;
  }

  /** See `Planner.watchForNewRuns`. */
  watch(onNewRun: (run: ModelRun) => void): () => void {
    const timer = setInterval(() => {
      this.#findNewRun().then(
        (run) => {
          if (run) onNewRun(run);
        },
        () => {
          // The weather that is loaded still holds, and the next look is minutes away.
        },
      );
    }, LOOK_FOR_RUNS_EVERY_MS);
    return () => {
      clearInterval(timer);
    };
  }

  async #findNewRun(): Promise<ModelRun | null> {
    const loaded = this.#loaded;
    if (!loaded) return null;
    const { area, span, wind } = await loaded.weather;
    for (const [model] of modelsFor(loaded.request.windSource, area)) {
      if (!model) continue;
      const { run } = await chooseRun(model, span, Date.now() / 1000);
      const used = wind.runs.find((old) => old.model === model.name);
      if (run && run.timeUnixS > (used?.timeUnixS ?? -Infinity)) {
        if (this.#loaded === loaded) this.#loaded = null;
        return { model: model.name, timeUnixS: run.timeUnixS };
      }
    }
    return null;
  }
}

/** Full hours, so that leaving "now" is still the same trip a few minutes later. */
function toRequest({ daySail = null, ...trips }: Trips): CourseRequest {
  const { firstDepartureUnixS: first, lastDepartureUnixS: last } = trips;
  return {
    ...trips,
    daySail,
    firstDepartureUnixS: Math.floor(first / SECONDS_PER_HOUR) * SECONDS_PER_HOUR,
    lastDepartureUnixS: Math.ceil(last / SECONDS_PER_HOUR) * SECONDS_PER_HOUR,
  };
}

function covers(loaded: CourseRequest, asked: CourseRequest): boolean {
  const place = ({ points, windSource, correctsHabits, daySail, leastDepth }: CourseRequest) =>
    JSON.stringify([points, windSource, correctsHabits, daySail, leastDepth]);
  return (
    place(loaded) === place(asked) &&
    loaded.firstDepartureUnixS <= asked.firstDepartureUnixS &&
    loaded.lastDepartureUnixS >= asked.lastDepartureUnixS
  );
}
