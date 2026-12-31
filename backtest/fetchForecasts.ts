/**
 * Saves the forecasts of past days that the site would have used, read with the code of the site.
 * It takes the list from `weather-router-backtest forecast-jobs` on standard input. Files that are
 * already there are skipped, so it can be stopped and started again.
 */

import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createServer } from '../web/node_modules/vite/dist/node/index.js';
import type { Position } from '../web/src/position';
import type { LatLonBox } from '../web/src/weather/cropping';
import type { OpenMeteoModel } from '../web/src/weather/openMeteoModels';
import { makePoliteFetch } from './politeFetch.ts';

/** One line of the list. Box: south, west, north, east. Start and finish: latitude, longitude. */
interface Job {
  model: string;
  box: [number, number, number, number];
  start: [number, number];
  finish: [number, number];
  started_before: number;
  first_time: number;
  last_time: number;
  out: string;
}

const REFUSED = 3;
const LAND = new URL('../web/public/map/land/', import.meta.url);
const ENGINE = new URL('../web/src/engine/pkg/weather_router_web_bg.wasm', import.meta.url);
/**
 * The rows of one area lie 45 KB apart in the regional files and 300 KB apart in the global ones.
 * So a longer read brings the next rows along in the first kind and only waste in the second.
 */
const REGIONAL_READ_BYTES = 262_144;
const GLOBAL_READ_BYTES = 16_384;

const fetchFromNetwork = globalThis.fetch;
let isGlobalCurrentClosed = false;
const fetchWhatIsOpen: typeof fetch = (input, init) =>
  isGlobalCurrentClosed && new Request(input).url.includes('//openmeteo.')
    ? Promise.reject(new Error('The global current is a file of its own.'))
    : fetchFromNetwork(input, init);
const polite = makePoliteFetch(fetchWhatIsOpen, (problem) => {
  console.log(`Stopped, because a server refused: ${problem}`);
  process.exit(REFUSED);
});
globalThis.fetch = polite.fetch;

const vite = await createServer({
  root: fileURLToPath(new URL('../web/', import.meta.url)),
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  appType: 'custom',
  logLevel: 'error',
});
const load = <Module>(path: string) => vite.ssrLoadModule(path) as Promise<Module>;
const models = await load<typeof import('../web/src/weather/openMeteoModels')>(
  '/src/weather/openMeteoModels.ts',
);
const { loadFirstThatFits, rrfsFor } = await load<typeof import('../web/src/weather/bestWind')>(
  '/src/weather/bestWind.ts',
);
const { findEnsemble, loadEnsemble } = await load<
  typeof import('../web/src/ensemble/ensembleWind')
>('/src/ensemble/ensembleWind.ts');

const engine = await load<typeof import('../web/src/engine/pkg/weather_router_web')>(
  '/src/engine/pkg/weather_router_web.js',
);
await engine.default({ module_or_path: await readFile(ENGINE) });
const { loadCurrents } =
  await load<typeof import('../web/src/water/currents')>('/src/water/currents.ts');
const { tilesIn } =
  await load<typeof import('../web/src/land/landTiles')>('/src/land/landTiles.ts');

let failures = 0;
for await (const line of createInterface({ input: process.stdin })) {
  const job = JSON.parse(line) as Job;
  if (existsSync(job.out) || existsSync(leftOutNote(job))) continue;
  try {
    const notices = await saveForecast(job);
    console.log([`Done with ${job.out}`, ...notices].join('. '));
  } catch (error) {
    failures++;
    console.log(`Failed ${job.out}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
await vite.close();
console.log(`Done, with ${failures} failures.`);
process.exitCode = failures > 0 ? 1 : 0;

function saveForecast(job: Job): Promise<string[]> {
  switch (job.model) {
    case 'ECMWF ensemble':
      return saveEnsemble(job);
    case 'NOAA current':
      return saveCoastalCurrent(job);
    default:
      return saveModel(job);
  }
}

async function saveModel(job: Job): Promise<string[]> {
  const box = boxOf(job);
  const model = modelOf(job.model, box);
  const isGlobal = [models.ECMWF, models.ECMWF_OCEAN, models.ECMWF_WAVES].includes(model);
  polite.setReadAhead(isGlobal ? GLOBAL_READ_BYTES : REGIONAL_READ_BYTES);
  // No boat has a limit for gusts here, and without them the files are a third smaller.
  const windOnly = { ...model, gust: undefined };
  const { file, notices } = await loadFirstThatFits(
    [windOnly],
    box,
    spanOf(job),
    job.started_before,
  );
  if (file === null) {
    // The site goes on without this model, so the backtest has to do the same.
    const reason = notices.join(' ') || 'The model has nothing for this area.';
    await save(leftOutNote(job), async (part) => writeFile(part, `${reason}\n`));
    return ['The site leaves this model out', reason];
  }
  await save(job.out, async (part) => writeFile(part, file.bytes));
  return notices;
}

/** The backtest looks for this name too, in forecast_jobs.py. */
function leftOutNote({ out }: Job): string {
  return out.replace(/\.wind$/, '.left-out.txt');
}

async function saveEnsemble(job: Job): Promise<string[]> {
  polite.setReadAhead(0);
  const offer = await findEnsemble(boxOf(job), spanOf(job), job.started_before);
  const windOnly = offer.tiles.filter(({ variable }) => variable !== 'gust');
  const { members, notices } = await loadEnsemble({ ...offer, tiles: windOnly }, () => undefined);
  await saveFolder(job.out, members);
  return notices;
}

/**
 * NOAA's part of what the site loads. The global current comes from the server that another run of
 * this program may be busy with, so it is a file of its own in the other list.
 */
async function saveCoastalCurrent(job: Job): Promise<string[]> {
  polite.setReadAhead(0);
  const { fromUnixS, untilUnixS } = spanOf(job);
  const way = await wayOverWater(job);
  // The site looks for the newest run at this moment, so here that moment is in the past.
  const realNow = Date.now;
  Date.now = () => job.started_before * 1000;
  isGlobalCurrentClosed = true;
  try {
    const { files, notices } = await loadCurrents(boxOf(job), fromUnixS, untilUnixS, way);
    if (files.length === 0) throw new Error(notices.join(' '));
    await saveFolder(job.out, files);
    return notices;
  } finally {
    Date.now = realNow;
    isGlobalCurrentClosed = false;
  }
}

async function wayOverWater(job: Job): Promise<Position[]> {
  const tiles = await Promise.all(
    // A tile without a file is all water.
    tilesIn(boxOf(job)).map((name) => readFile(new URL(`${name}.bin`, LAND)).catch(() => null)),
  );
  const coastline = new engine.Coastline(tiles.filter((tile) => tile !== null));
  const [start, finish] = [job.start, job.finish].map(([latDeg, lonDeg]) => ({ latDeg, lonDeg }));
  try {
    return JSON.parse(coastline.way_over_water(JSON.stringify({ start, finish }))) as Position[];
  } finally {
    coastline.free();
  }
}

async function saveFolder(out: string, files: Uint8Array[]): Promise<void> {
  await save(out, async (part) => {
    await mkdir(part, { recursive: true });
    for (const [number, bytes] of files.entries()) {
      await writeFile(`${part}/${String(number).padStart(2, '0')}.wind`, bytes);
    }
  });
}

/** Written under another name first, so that a stopped run leaves nothing half done behind. */
async function save(out: string, write: (part: string) => Promise<void>): Promise<void> {
  await mkdir(dirname(out), { recursive: true });
  await write(`${out}.part`);
  await rename(`${out}.part`, out);
}

function modelOf(name: string, box: LatLonBox): OpenMeteoModel {
  switch (name) {
    case 'HRRR':
      return models.HRRR;
    case 'RRFS':
      return rrfsFor(box);
    case 'ECMWF':
      return models.ECMWF;
    case 'ECMWF 0.25':
      return models.ECMWF_OCEAN;
    case 'ECMWF waves':
      return models.ECMWF_WAVES;
    case 'Copernicus current':
      return models.GLOBAL_CURRENT;
    case 'Copernicus current, thinned':
      return models.GLOBAL_CURRENT_OCEAN;
    default:
      throw new Error(`There is no model with the name ${name}.`);
  }
}

function boxOf({ box: [southDeg, westDeg, northDeg, eastDeg] }: Job): LatLonBox {
  return { southDeg, westDeg, northDeg, eastDeg };
}

function spanOf({ first_time, last_time }: Job) {
  return { fromUnixS: first_time, untilUnixS: last_time };
}
