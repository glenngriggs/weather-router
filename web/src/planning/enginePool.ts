/** A few engines side by side, each in its own worker with its own copy of land and weather. */

import {
  RouterWorker,
  type CallName,
  type CourseWeather,
  type WeatherFiles,
  type WorkerCalls,
} from '../engine/engine';

/** What an engine has to hold before it can answer. Two are the same if all parts are. */
export interface EngineState {
  weather: CourseWeather;
  boatJson: string;
  wind: WeatherFiles;
}

const MOST_ENGINES = 4;
/**
 * For all engines together. One takes 0.2 GB for a day on a lake and 0.7 GB for five days at sea,
 * and a browser closes a tab that takes too much.
 */
const MOST_BYTES = 3e9;

interface Turn {
  weather: CourseWeather;
  start: () => void;
}

export class EnginePool {
  // One core is left for the page.
  readonly #most = Math.max(1, Math.min(MOST_ENGINES, navigator.hardwareConcurrency - 1));
  readonly #free: PooledEngine[] = [];
  readonly #waiting: Turn[] = [];
  #busy = 0;
  /** What the largest engine takes with this weather. Null until the first one has loaded it. */
  #measured: { weather: CourseWeather; engineBytes: number } | null = null;

  /** Waits for its turn, brings an engine into the state and lets it answer. */
  async call<Name extends CallName>(
    state: EngineState,
    name: Name,
    input: WorkerCalls[Name]['input'],
    signal?: AbortSignal,
  ): Promise<WorkerCalls[Name]['answer']> {
    await new Promise<void>((start) => {
      this.#waiting.push({ weather: state.weather, start });
      this.#startWaiting();
    });
    const engine = this.#take(state);
    try {
      signal?.throwIfAborted();
      this.#measure(state.weather, await engine.load(state, signal));
      return await engine.call(name, input, signal);
    } catch (error) {
      engine.close();
      throw error;
    } finally {
      this.#free.push(engine);
      this.#busy--;
      this.#startWaiting();
    }
  }

  /** Gives back the memory of all engines that have nothing to do. They start again when needed. */
  rest(): void {
    for (const engine of this.#free) engine.close();
    this.#measured = null;
  }

  #startWaiting(): void {
    for (let [next] = this.#waiting; next && this.#hasRoom(next.weather); [next] = this.#waiting) {
      this.#waiting.shift();
      this.#busy++;
      next.start();
    }
  }

  /** The first engine with new weather runs alone, because nobody knows its size yet. */
  #hasRoom(weather: CourseWeather): boolean {
    if (this.#busy === 0) return true;
    if (this.#busy >= this.#most || this.#measured?.weather !== weather) return false;
    return (this.#busy + 1) * this.#measured.engineBytes <= MOST_BYTES;
  }

  #measure(weather: CourseWeather, bytes: number): void {
    const before = this.#measured?.weather === weather ? this.#measured.engineBytes : 0;
    this.#measured = { weather, engineBytes: Math.max(before, bytes) };
    this.#startWaiting();
  }

  #take(state: EngineState): PooledEngine {
    for (const engine of this.#free) if (!engine.hasWeather(state.weather)) engine.close();
    const ready = this.#free.findIndex((engine) => engine.holds(state));
    // Without one that is ready, the one that has rested longest.
    const [engine] = this.#free.splice(Math.max(0, ready), 1);
    return engine ?? new PooledEngine();
  }
}

class PooledEngine {
  #worker: RouterWorker | null = null;
  #state: EngineState | null = null;
  #bytes = 0;

  hasWeather(weather: CourseWeather): boolean {
    return this.#state?.weather === weather;
  }

  holds({ weather, boatJson, wind }: EngineState): boolean {
    return this.#hasCourse(weather, boatJson) && this.#state?.wind === wind;
  }

  /** Answers with the memory that the engine takes. */
  async load(state: EngineState, signal?: AbortSignal): Promise<number> {
    if (this.holds(state)) return this.#bytes;
    this.#worker ??= new RouterWorker();
    const { weather, boatJson, wind } = state;
    if (this.#hasCourse(weather, boatJson)) {
      this.#bytes = await this.#worker.call('replaceWind', wind, { signal });
    } else {
      const { landTiles, leastDepth, area, current, waves } = weather;
      const setup = {
        landTiles,
        leastDepth,
        area,
        wind,
        current: current.files,
        waves: waves.files,
        boatJson,
      };
      this.#bytes = await this.#worker.call('prepareEngine', setup, { signal });
    }
    this.#state = state;
    return this.#bytes;
  }

  async call<Name extends CallName>(
    name: Name,
    input: WorkerCalls[Name]['input'],
    signal?: AbortSignal,
  ): Promise<WorkerCalls[Name]['answer']> {
    if (!this.#worker) throw new Error('This engine has no weather yet.');
    return this.#worker.call(name, input, { signal });
  }

  close(): void {
    this.#worker?.close();
    this.#worker = null;
    this.#state = null;
  }

  #hasCourse(weather: CourseWeather, boatJson: string): boolean {
    return this.hasWeather(weather) && this.#state?.boatJson === boatJson;
  }
}
