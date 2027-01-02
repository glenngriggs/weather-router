/** Runs in a web worker, so that the page never freezes. */

import { makeWindGrid } from '../chart/makeWindGrid';
import { checkDepths } from '../depth/checkDepths';
import { findEnsemble, loadEnsemble } from '../ensemble/ensembleWind';
import type { LeastDepth } from '../land/landFolder';
import { loadWind } from '../weather/bestWind';
import { loadWideWind } from '../weather/wideWind';
import { clearCourse } from './clearCourse';
import { loadCourse } from './courseWeather';
import type {
  AreaAnswer,
  CallName,
  EngineResult,
  EngineRouteAnswer,
  EngineWork,
  Progress,
  WorkerCalls,
  WorkerMessage,
  WorkerRequest,
} from './engine';
import { explainProblem } from './engineErrors';
import { offerEnsemble } from './ensembleArea';
import init, { Coastline, Engine } from './pkg/weather_router_web.js';
import wasmUrl from './pkg/weather_router_web_bg.wasm?url';
import { sketchOf } from './routeSketch';

const BYTES_PER_MB = 1e6;

type Handlers = {
  [Name in CallName]: (
    input: WorkerCalls[Name]['input'],
  ) => WorkerCalls[Name]['answer'] | Promise<WorkerCalls[Name]['answer']>;
};

let engine: Engine | null = null;
/** Of the course that this worker has loaded. */
let leastDepth: LeastDepth = 'off';
let memory: WebAssembly.Memory | null = null;

const handlers: Handlers = {
  loadCourse: (request) => {
    ({ leastDepth } = request);
    return loadCourse(request);
  },
  clearCourse,
  checkDepths,
  makeWindGrid: ({ files, box, span }) => makeWindGrid(files, box, span),
  loadWideWind,
  loadWind: ({ area, span, beforeUnixS, ...choice }) => loadWind(choice, area, span, beforeUnixS),
  offerEnsemble,
  loadEnsemble: async ({ area, span }) =>
    loadEnsemble(await findEnsemble(area, span, Date.now() / 1000), ({ doneBytes, totalBytes }) => {
      const [doneMb, totalMb] = [doneBytes, totalBytes].map((bytes) =>
        Math.round(bytes / BYTES_PER_MB),
      );
      report(
        doneBytes === totalBytes
          ? // The wind of all members still has to be packed, which takes a while for an ocean.
            { text: 'Preparing the ensemble', share: null }
          : {
              text: `Loading the ensemble, ${doneMb} of ${totalMb} MB`,
              share: doneBytes / totalBytes,
            },
      );
    }),
  prepareEngine: ({ landTiles, area, wind, current, waves, boatJson, ...setup }) => {
    ({ leastDepth } = setup);
    // The old one goes first, because both together may not fit in memory.
    engine?.free();
    engine = null;
    const coastline = new Coastline(landTiles);
    engine = new Engine(coastline, JSON.stringify(area), wind, current, waves, boatJson);
    return usedBytes();
  },
  replaceWind: (files) => {
    readyEngine().replace_wind(files);
    return usedBytes();
  },
  findRoutes: (work) =>
    answerAll(work, (ready, request) => {
      const startedMs = performance.now();
      const answer = JSON.parse(ready.find_route(request)) as EngineRouteAnswer;
      return { ...answer, searchMs: performance.now() - startedMs };
    }),
  sketchRoutes: (work) =>
    answerAll(work, (ready, request) =>
      sketchOf(JSON.parse(ready.find_route(request)) as EngineRouteAnswer),
    ),
  findAreas: (work) =>
    answerAll(work, (ready, request) => JSON.parse(ready.reach_area(request)) as AreaAnswer),
};

function answerAll<Request, Answer>(
  { closedAreas, requests }: EngineWork<Request>,
  answer: (engine: Engine, requestJson: string) => Answer,
): EngineResult<Answer>[] {
  const ready = readyEngine();
  ready.close_areas(JSON.stringify(closedAreas));
  return requests.map((request) => {
    try {
      return { answer: answer(ready, JSON.stringify(request)), problem: null };
    } catch (error) {
      // After a fault inside the engine nothing it says can be trusted.
      if (error instanceof WebAssembly.RuntimeError) throw error;
      return { problem: explainProblem(error, leastDepth) };
    }
  });
}

function readyEngine(): Engine {
  if (!engine) throw new Error('The engine has no weather yet.');
  return engine;
}

/** The memory of the engine only ever grows. */
function usedBytes(): number {
  return memory?.buffer.byteLength ?? 0;
}

function report(progress: Progress): void {
  send({ kind: 'progress', progress });
}

function send(message: WorkerMessage): void {
  self.postMessage(message);
}

async function answer<Name extends CallName>({ name, input }: WorkerRequest<Name>) {
  ({ memory } = await init({ module_or_path: wasmUrl }));
  return handlers[name](input);
}

self.onmessage = ({ data }: MessageEvent<WorkerRequest>) => {
  answer(data).then(
    (done) => {
      send({ kind: 'answer', answer: done });
    },
    (error: unknown) => {
      send({ kind: 'error', text: messageFor(error) });
    },
  );
};

function messageFor(error: unknown): string {
  if (error instanceof WebAssembly.RuntimeError) {
    return `The router has a fault and stopped: ${error.message}. Change the course or the time a little and try again.`;
  }
  return explainProblem(error, leastDepth);
}
