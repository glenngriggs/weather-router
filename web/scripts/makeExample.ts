/**
 * Writes src/page/example.json, the route that is on the chart on a first visit. Run it with
 * `npm run example` in this folder. It asks the real planner, with the forecast of right now.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';
import type { WorkerMessage, WorkerRequest } from '../src/engine/engine';
import type { ExampleFile } from '../src/page/exampleFile';
import type { Form } from '../src/page/form';

const OUTPUT = new URL('../src/page/example.json', import.meta.url);
const SITE = '/weather-router/';
/** The wind is for the eye only, and this is half of what the page makes for itself. */
const WIND_CELLS = 20;
const LEAVE_AFTER_HOURS = 12;

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
const load = <Module>(path: string) => vite.ssrLoadModule(path) as Promise<Module>;

readSiteFromDisk();
await runWorkersHere();

const { boatOf, loadTable } = await load<typeof import('../src/page/boats')>('/src/page/boats.ts');
const { firstTimes, toPlan } = await load<typeof import('../src/page/form')>('/src/page/form.ts');
const { fieldOf } = await load<typeof import('../src/page/session.svelte')>(
  '/src/page/session.svelte.ts',
);
const { FIRST_SETTINGS } =
  await load<typeof import('../src/page/settings')>('/src/page/settings.ts');
const { roundNumbers, thinRoute } = await load<typeof import('../src/page/exampleFile')>(
  '/src/page/exampleFile.ts',
);
const { Planner } = await load<typeof import('../src/planning/plan')>('/src/planning/plan.ts');
const { makeWindGrid } =
  await load<typeof import('../src/chart/windGrid')>('/src/chart/windGrid.ts');
const { boxAround } = await load<typeof import('../src/passageArea')>('/src/passageArea.ts');

// Deep water all the way, so the route also makes sense to someone with a chart.
const zone = 'America/New_York';
const from = { label: 'Egmont Key, Florida', latDeg: 27.6, lonDeg: -82.85, zone };
const to = { label: 'Dry Tortugas, Florida', latDeg: 24.66, lonDeg: -82.86, zone };
const boat = boatOf('f-27');
const madeUnixS = Math.round(Date.now() / 1000);
const form: Form = {
  from: fieldOf(from),
  to: fieldOf(to),
  boatId: boat.id,
  mode: 'race',
  ...firstTimes(madeUnixS + LEAVE_AFTER_HOURS * 3600, zone),
  everyHours: 3,
  backBy: '18:00',
  marks: [],
  areas: [],
};
const plan = toPlan(form, FIRST_SETTINGS, boat, await loadTable(boat, form.mode), madeUnixS);

const planner = new Planner();
const route = await planner.findRoute(plan.question);
const comparison = await planner.compareRoutes(plan.question, route);
const span = { fromUnixS: route.departureUnixS, untilUnixS: route.finishUnixS };
const wind = await makeWindGrid(route.windFiles, boxAround(route.track, 40), span, WIND_CELLS);

const file: ExampleFile = {
  madeUnixS,
  boatId: boat.id,
  basis: {
    from,
    to,
    plan: { ...plan, question: { ...plan.question, boatJson: '' } },
    newRun: null,
    chosenDepartureUnixS: null,
    isFirst: false,
    route: { ...thinRoute(route, 5), windFiles: [] },
    departures: null,
    area: null,
    spareS: null,
  },
  comparison: {
    ...comparison,
    others: comparison.others.map((other) =>
      other.route ? { ...other, route: thinRoute(other.route, 20) } : other,
    ),
  },
  wind,
};
await writeFile(OUTPUT, `${JSON.stringify(file, roundNumbers)}\n`);
await vite.close();
process.exit();

/** The files of the site come from this folder and the weather from the network. */
function readSiteFromDisk(): void {
  const fetchFromNetwork = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith(SITE)) return fetchFromNetwork(input, init);
    const path = url.slice(SITE.length);
    const folder = path.startsWith('map/') ? '../public/' : '../';
    const bytes = await readFile(new URL(folder + path, import.meta.url)).catch(() => null);
    const headers = path.endsWith('.wasm') ? { 'Content-Type': 'application/wasm' } : undefined;
    return bytes ? new Response(bytes, headers && { headers }) : new Response('', { status: 404 });
  };
}

/** Node has other workers than a browser. These share the script and its engine and take turns. */
async function runWorkersHere(): Promise<void> {
  const inside: {
    postMessage: (message: WorkerMessage) => void;
    onmessage?: (event: { data: WorkerRequest }) => void;
  } = { postMessage: () => undefined };
  let turn = Promise.resolve();
  class LocalWorker {
    onmessage: ((event: { data: WorkerMessage }) => void) | null = null;
    #isClosed = false;

    postMessage(data: WorkerRequest): void {
      turn = turn.then(
        () =>
          new Promise((done) => {
            if (this.#isClosed) {
              done();
              return;
            }
            inside.postMessage = (message) => {
              this.onmessage?.({ data: message });
              if (message.kind !== 'progress') done();
            };
            inside.onmessage?.({ data: structuredClone(data) });
          }),
      );
    }

    terminate(): void {
      this.#isClosed = true;
    }
  }
  // Two cores leave the planner one engine, and there is only one here.
  Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: 2 } });
  Object.assign(globalThis, { self: inside, Worker: LocalWorker });
  await load('/src/engine/worker.ts');
}
