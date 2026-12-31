import { LandTiles } from '../land/landTiles';
import { areaAround, lengthNm } from '../passageArea';
import type { Position } from '../position';
import { loadCurrents } from '../water/currents';
import { loadWaves } from '../water/waves';
import { loadBestWind, type LoadedWind } from '../weather/bestWind';
import type { Limits, RouteAnswer, RouteRequest, WorkerMessage } from './engine';
import init, { Coastline, Engine } from './pkg/weather_router_web.js';
import wasmUrl from './pkg/weather_router_web_bg.wasm?url';

/** The answer from Rust, see web/engine/src/lib.rs. */
interface EngineAnswer extends Pick<
  RouteAnswer,
  'finishUnixS' | 'track' | 'brokenLimits' | 'uncheckedLimits'
> {
  searchedFinishUnixS: number;
  touches: Position[];
}

const LAND_FOLDER = `${import.meta.env.BASE_URL}map/land/`;
const SECONDS_PER_HOUR = 3600;
/** Wind is loaded for a passage at this speed, plus a day. Few passages take longer. */
const SLOW_PASSAGE_KN = 4;
const SPARE_HOURS = 24;
/** The search and the simulator check each other. A larger difference is a bug. */
const MOST_DIFFERENCE = 0.01;

self.onmessage = ({ data }: MessageEvent<RouteRequest>) => {
  answerRequest(data).then(
    (answer) => {
      send({ kind: 'answer', answer });
    },
    (error: unknown) => {
      send({ kind: 'error', text: error instanceof Error ? error.message : String(error) });
    },
  );
};

function send(message: WorkerMessage): void {
  self.postMessage(message);
}

async function answerRequest(request: RouteRequest): Promise<RouteAnswer> {
  const { start, finish, departureUnixS, boatJson, limits } = request;
  checkLimits(limits);
  send({ kind: 'progress', text: 'Loading weather and coastline' });
  await init({ module_or_path: wasmUrl });
  const { way, coastline } = await findWayOverWater(start, finish);
  const longestHours = lengthNm(way) / SLOW_PASSAGE_KN + SPARE_HOURS;
  const untilUnixS = departureUnixS + longestHours * SECONDS_PER_HOUR;
  const area = areaAround(way);
  const [wind, current, waves] = await Promise.all([
    loadBestWind(area, { fromUnixS: departureUnixS, untilUnixS }, Date.now() / 1000),
    orNothing('current', loadCurrents(area, departureUnixS, untilUnixS, way)),
    orNothing('waves', loadWaves(area, departureUnixS, untilUnixS)),
  ]);

  const engine = new Engine(
    coastline,
    JSON.stringify(area),
    wind.files,
    current.files,
    waves.files,
    boatJson,
  );
  send({ kind: 'progress', text: 'Looking for the fastest route' });
  const startedMs = performance.now();
  const answerJson = engine.find_route(JSON.stringify({ start, finish, departureUnixS, limits }));
  const searchMs = performance.now() - startedMs;

  const answer = JSON.parse(answerJson) as EngineAnswer;
  const difference =
    (answer.searchedFinishUnixS - departureUnixS) / (answer.finishUnixS - departureUnixS) - 1;
  const notices: string[] = [];
  if (Math.abs(difference) > MOST_DIFFERENCE) {
    notices.push(
      `The check of this route differs by ${(Math.abs(difference) * 100).toFixed(1)} percent. Do not rely on the arrival time.`,
    );
  }
  const touched = answer.touches[0];
  if (touched) {
    notices.push(
      `This route touches land or a closed area near ${touched.latDeg.toFixed(3)}, ${touched.lonDeg.toFixed(3)}. Do not sail it.`,
    );
  }
  const { finishUnixS, track, brokenLimits, uncheckedLimits } = answer;
  return {
    finishUnixS,
    track,
    brokenLimits,
    uncheckedLimits,
    runs: [...wind.runs, ...current.runs, ...waves.runs],
    notices: [...wind.notices, ...current.notices, ...waves.notices, ...notices],
    searchMs,
  };
}

/** A passage can be planned without current or waves, but the person has to know. */
async function orNothing(what: string, loading: Promise<LoadedWind>): Promise<LoadedWind> {
  try {
    return await loading;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      files: [],
      runs: [],
      notices: [`The ${what} could not be loaded, so the route leaves it out. ${reason}`],
    };
  }
}

/** JSON turns a number that is not finite into null, and null means no limit. */
function checkLimits(limits: Limits): void {
  if (Object.values(limits).some((value) => value !== null && !(value > 0 && value < Infinity))) {
    throw new Error('A limit has to be a number above zero.');
  }
}

/**
 * The way around land decides which area to load. Land outside the area counts as water, so
 * the way is looked for again until all land around it is loaded.
 */
async function findWayOverWater(start: Position, finish: Position) {
  const land = new LandTiles(LAND_FOLDER);
  let way = [start, finish];
  for (;;) {
    const coastline = new Coastline(await land.load(areaAround(way)));
    const wayJson = coastline.way_over_water(JSON.stringify({ start, finish }));
    way = JSON.parse(wayJson) as Position[];
    if (land.holds(areaAround(way))) return { way, coastline };
    coastline.free();
  }
}
