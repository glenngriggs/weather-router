import type { EngineRouteRequest } from '../engine/engine';
import { lengthNm } from '../passageArea';
import { pointsBetween } from '../position';
import { ask, only, sourcesOf, type Job } from './job';
import type { Route, RouteAnswer } from './plan';
import { areClose, formatSpan } from './reasons';
import { faultsAgainst, nameDangers, routeRequest, toRoute } from './routes';

/** On a shorter way the full search takes a second or two, and nobody needs two answers. */
const LONG_WAY_NM = 500;
/** How far the straight route may leave the way, as a share of it: enough to tack or gybe. */
const STRAIGHT_BAND_SHARE = 0.03;
const SMALLEST_BAND_NM = 1;
/** The engine draws a band straight on the chart, which is not the shortest way over an ocean. */
const BAND_POINT_EVERY_NM = 50;

/**
 * The full search now and then misses a route that is faster, most of all near patchy calms, so
 * the straight way is tried too. On a long way `onFirst` gets a quick route before that.
 */
export async function findBestRoute(
  job: Job,
  onFirst?: (route: RouteAnswer) => void,
): Promise<RouteAnswer> {
  // If there is no route, the full search says why.
  if (onFirst && lengthNm(job.weather.way) >= LONG_WAY_NM) {
    const first = await findRoute(job, { isQuick: true }).catch(() => null);
    if (first) onFirst(first);
  }
  const [full, straight] = await Promise.all([
    findRoute(job),
    findRoute(job, straightBand(job)).catch(() => null),
  ]);
  return pickRoute(full, straight);
}

/**
 * The route of the full search, unless the straight one is clearly faster and nothing speaks
 * against it. If the full one breaks a limit or is not safe, a straight one without faults is
 * better, even if it is slower.
 */
export function pickRoute(full: RouteAnswer, straight: RouteAnswer | null): RouteAnswer {
  if (!straight || faultsAgainst(full, straight).length > 0) return full;
  if (isSound(full) && !isSurelyFaster(straight, full)) return full;
  return { ...straight, origin: `Best is the straight way. ${flawOf(full, straight)}` };
}

/** By the search and by its check, and by more than quick searches differ. */
export function isSurelyFaster(route: Route, than: Route): boolean {
  const { departureUnixS, finishUnixS, searchedFinishUnixS } = route;
  const latestS = Math.max(finishUnixS, searchedFinishUnixS) - departureUnixS;
  return latestS < durationOf(than) && !areClose(latestS, durationOf(than));
}

function flawOf(full: RouteAnswer, straight: RouteAnswer): string {
  const found = 'The full search found only one that';
  if (full.brokenLimits.length > 0) return `${found} breaks a limit.`;
  if (!isSound(full)) return `${found} is not safe: ${nameDangers(full).join(', ')}.`;
  const longer = formatSpan(durationOf(full) - durationOf(straight));
  // docs/ROUTING.md has the measurements under "Quick search".
  return `${found} takes ${longer} longer. This can be chance, because near patchy calms the search is only good to about an hour.`;
}

function isSound(route: RouteAnswer): boolean {
  return route.brokenLimits.length === 0 && nameDangers(route).length === 0;
}

function durationOf({ finishUnixS, departureUnixS }: Route): number {
  return finishUnixS - departureUnixS;
}

/** Keeps a route near the shortest way over water. */
export function straightBand({ weather: { way } }: Job): Partial<EngineRouteRequest> {
  return {
    band: {
      track: way.flatMap((to, i) => pointsBetween(way[i - 1] ?? to, to, BAND_POINT_EVERY_NM)),
      distanceNm: Math.max(SMALLEST_BAND_NM, STRAIGHT_BAND_SHARE * lengthNm(way)),
    },
  };
}

/** One search, with everything the sailor should know about the weather it used. */
export async function findRoute(
  job: Job,
  more?: Partial<EngineRouteRequest>,
): Promise<RouteAnswer> {
  const { question, weather, work } = job;
  work.onProgress?.({ text: 'Looking for the fastest route', share: null });
  const result = only(await ask(job, 'findRoutes', [routeRequest(question, more)]));
  if (result.problem !== null) throw new Error(result.problem);
  const route = toRoute(result.answer, question);
  const { notices, ...sources } = sourcesOf(weather);
  const { searchMs } = result.answer;
  const allNotices = [...notices, ...route.notices];
  return { ...route, ...sources, notices: allNotices, way: weather.way, origin: null, searchMs };
}
