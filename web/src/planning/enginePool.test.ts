import { afterEach, expect, test, vi } from 'vitest';
import type { CourseWeather, WorkerMessage, WorkerRequest } from '../engine/engine';
import { EnginePool, type EngineState } from './enginePool';

/** A worker that answers when the test says so. */
class SlowWorker {
  static all: SlowWorker[] = [];
  /** What each engine says it takes. */
  static bytes = 0;
  onmessage: ((event: { data: WorkerMessage }) => void) | null = null;
  asked: string[] = [];
  isClosed = false;

  constructor() {
    SlowWorker.all.push(this);
  }

  postMessage({ name }: WorkerRequest): void {
    this.asked.push(name);
    // Setting up takes no time here. Only the real work waits.
    if (name === 'prepareEngine' || name === 'replaceWind') this.finish(SlowWorker.bytes);
  }

  finish(answer: number | [] = []): void {
    this.onmessage?.({ data: { kind: 'answer', answer } });
  }

  terminate(): void {
    this.isClosed = true;
  }
}

function poolOn(cores: number, engineBytes = 0.2e9): EnginePool {
  SlowWorker.all = [];
  SlowWorker.bytes = engineBytes;
  vi.stubGlobal('Worker', SlowWorker);
  vi.stubGlobal('navigator', { hardwareConcurrency: cores });
  return new EnginePool();
}
afterEach(() => vi.unstubAllGlobals());

const settled = () => new Promise((resolve) => setTimeout(resolve));
const NO_FILES = { files: [], runs: [], notices: [] };
const WEATHER = { landTiles: [], current: NO_FILES, waves: NO_FILES } as unknown as CourseWeather;
const state = (more: Partial<EngineState> = {}): EngineState => ({
  weather: WEATHER,
  boatJson: '{}',
  wind: [],
  ...more,
});
const work = { closedAreas: [], requests: [] };

test.each([
  [1, 0.2e9, 1],
  [3, 0.2e9, 2],
  [32, 0.2e9, 4],
  [32, 1.2e9, 2],
  [32, 1.8e9, 1],
])('on %i cores with %d bytes each it runs %i engines', async (cores, bytes, engines) => {
  const pool = poolOn(cores, bytes);
  const one = state();
  const calls = Array.from({ length: 6 }, () => pool.call(one, 'sketchRoutes', work));
  await settled();
  expect(SlowWorker.all).toHaveLength(engines);
  // Everything that waits gets its turn.
  for (let i = 0; i < 6; i++) {
    for (const worker of SlowWorker.all) worker.finish();
    await settled();
  }
  await Promise.all(calls);
  expect(SlowWorker.all).toHaveLength(engines);
});

test('sets an engine up only when something has changed', async () => {
  const pool = poolOn(2);
  const first = state();
  const otherWind = { ...first, wind: [new Uint8Array()] };
  for (const next of [first, first, otherWind, { ...otherWind, boatJson: '[]' }]) {
    const call = pool.call(next, 'sketchRoutes', work);
    await settled();
    SlowWorker.all[0]?.finish();
    await call;
  }
  expect(SlowWorker.all[0]?.asked).toEqual([
    'prepareEngine',
    'sketchRoutes',
    'sketchRoutes',
    'replaceWind',
    'sketchRoutes',
    'prepareEngine',
    'sketchRoutes',
  ]);
});

test('new weather waits for the old one, and then takes its place', async () => {
  const pool = poolOn(32);
  const old = pool.call(state(), 'sketchRoutes', work);
  const next = pool.call(state({ weather: { ...WEATHER } }), 'sketchRoutes', work);
  await settled();
  expect(SlowWorker.all).toHaveLength(1);
  SlowWorker.all[0]?.finish();
  await old;
  await settled();
  expect(SlowWorker.all[0]?.isClosed).toBe(true);
  expect(SlowWorker.all).toHaveLength(2);
  SlowWorker.all[1]?.finish();
  await next;
});

test('a stop ends the search that runs and those that wait, and leaves the pool usable', async () => {
  const pool = poolOn(2);
  const stop = new AbortController();
  const calls = [1, 2].map(() => pool.call(state(), 'sketchRoutes', work, stop.signal));
  const endings = Promise.allSettled(calls);
  await settled();
  stop.abort(new Error('Stopped.'));
  expect((await endings).map(({ status }) => status)).toEqual(['rejected', 'rejected']);
  expect(SlowWorker.all).toHaveLength(1);
  expect(SlowWorker.all[0]?.isClosed).toBe(true);

  const next = pool.call(state(), 'sketchRoutes', work);
  await settled();
  SlowWorker.all[1]?.finish();
  expect(await next).toEqual([]);
});

test('gives back the memory of engines at rest', async () => {
  const pool = poolOn(2);
  const call = pool.call(state(), 'sketchRoutes', work);
  await settled();
  pool.rest();
  expect(SlowWorker.all[0]?.isClosed).toBe(false);
  SlowWorker.all[0]?.finish();
  await call;
  pool.rest();
  expect(SlowWorker.all[0]?.isClosed).toBe(true);
});
