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
/** The wind is for the eye only, and this is less than what the page makes for itself. */
const WIND_CELLS = 50;
/** As far as a large screen or a phone shows, or the first chart that anybody sees would be cut off. */
const SEEN = { southDeg: 22.5, westDeg: -84, northDeg: 30, eastDeg: -73.5 };
/** Long enough to choose a start at which the boat has to tack, or the chart shows little. */
const LEAVE_AFTER_HOURS = 36;

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
const load = <Module>(path: string) => vite.ssrLoadModule(path) as Promise<Module>;

readSiteFromDisk();
await runWorkersHere();

const { boatOf, loadTable } = await load<typeof import('../src/page/boats')>('/src/page/boats.ts');
const { emptyMark, firstTimes, toPlan } =
  await load<typeof import('../src/page/form')>('/src/page/form.ts');
const { fieldOf } = await load<typeof import('../src/page/session.svelte')>(
  '/src/page/session.svelte.ts',
);
const { FIRST_SETTINGS } =
  await load<typeof import('../src/page/settings')>('/src/page/settings.ts');
const { packWind, roundNumbers, thinRoute } = await load<typeof import('../src/page/exampleFile')>(
  '/src/page/exampleFile.ts',
);
const { placeAt } = await load<typeof import('../src/page/places')>('/src/page/places.ts');
const { Planner } = await load<typeof import('../src/planning/plan')>('/src/planning/plan.ts');
const { makeWindGrid } = await load<typeof import('../src/chart/makeWindGrid')>(
  '/src/chart/makeWindGrid.ts',
);
const { boxForWind } = await load<typeof import('../src/page/answer.svelte')>(
  '/src/page/answer.svelte.ts',
);
const { loadWideWind } = await load<typeof import('../src/weather/wideWind')>(
  '/src/weather/wideWind.ts',
);

// The finish is outside the reef, so the whole route is in deep water.
const from = {
  label: 'Palm Beach, Florida',
  latDeg: 26.77,
  lonDeg: -80.0,
  zone: 'America/New_York',
};
const to = { label: 'Off Hope Town, Abaco', latDeg: 26.53, lonDeg: -76.8, zone: 'America/Nassau' };
// Hole in the Wall, the southern tip of Abaco. Without it the shortest way is over the shallow Little
// Bahama Bank, which the router does not keep out of.
const tip = placeAt({ latDeg: 25.8, lonDeg: -77.17 });
const boat = boatOf('f-27');
const madeUnixS = Math.round(Date.now() / 1000);
const form: Form = {
  from: fieldOf(from),
  to: fieldOf(to),
  boatId: boat.id,
  mode: 'race',
  ...firstTimes(madeUnixS + LEAVE_AFTER_HOURS * 3600, from.zone),
  everyHours: 3,
  backBy: '18:00',
  marks: [{ ...emptyMark(1), ...fieldOf(tip) }],
  areas: [],
};
const plan = toPlan(form, FIRST_SETTINGS, boat, await loadTable(boat, form.mode), madeUnixS);

const planner = new Planner();
const route = await planner.findRoute(plan.question);
const comparison = await planner.compareRoutes(plan.question, route);
const span = { fromUnixS: route.departureUnixS, untilUnixS: route.finishUnixS };
const near = await makeWindGrid(route.windFiles, boxForWind(route.track), span, {
  longestSideCells: WIND_CELLS,
});
const far = await loadWideWind({
  source: FIRST_SETTINGS.windSource,
  box: SEEN,
  span,
  runs: route.runs,
  nowUnixS: madeUnixS,
});
if (!far) throw new Error('There is no wind around the route.');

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
  wind: { near: packWind(near), far: packWind(far) },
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
