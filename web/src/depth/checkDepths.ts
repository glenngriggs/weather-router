/** Says where on a route the depth was not checked, and where it crosses the banks of the Bahamas. */

import { isOverWater } from '../engine/clearCourse';
import { Coastline } from '../engine/pkg/weather_router_web.js';
import { fetchBytes } from '../fetchBytes';
import { sampleRoute, type RoutePoint } from '../geometry';
import { BANKS_FOLDER, CHARTS_FOLDER, type LeastDepth } from '../land/landFolder';
import { LandTiles } from '../land/landTiles';
import { boxAround } from '../passageArea';
import { distanceNm, type Position } from '../position';
import { stretchesWhere, type Stretch } from '../warnings/checked';
import { chartFinder, closeGaps, type Charted, type Coverage } from './chartCoverage';

export interface DepthRequest {
  leastDepth: LeastDepth;
  /** The points of each route, or places that have no order if it is an area. */
  routes: RoutePoint[][];
  isArea: boolean;
}

export interface DepthReport {
  /** Here there is no chart. */
  noChart: PartOfRoute;
  /** Here the best chart is so coarse that it can leave shoals out. */
  coarseChart: PartOfRoute;
  /** Here GEBCO shows less than 10 meters. */
  banks: PartOfRoute;
  passesBermuda: boolean;
}

export interface PartOfRoute {
  /** From 0 to 1: the part of the distance, or of the places in an area. */
  share: number;
  stretches: Stretch[];
}

/** About the side of one square of GEBCO, so that no bank fits in between. */
const STEP_NM = 0.25;
const AROUND_NM = 1;
/** Its reefs reach about 10 miles out from the islands, and nothing we have shows them. */
const BERMUDA: Position = { latDeg: 32.3, lonDeg: -64.8 };
const BERMUDA_NM = 20;

export async function checkDepths({
  leastDepth,
  routes,
  isArea,
}: DepthRequest): Promise<DepthReport[]> {
  const [findChart, banks] = await Promise.all([
    leastDepth === 'off' ? null : loadCharts(),
    new LandTiles(BANKS_FOLDER).load(boxAround(routes.flat(), AROUND_NM)),
  ]);
  // Outside the Bahamas and the Caribbean there are no tiles.
  const shallows = banks.length > 0 ? new Coastline(banks) : null;
  try {
    return routes.map((route) => report(route, isArea, findChart, shallows));
  } finally {
    shallows?.free();
  }
}

function report(
  route: RoutePoint[],
  isArea: boolean,
  findChart: ((place: Position) => Charted) | null,
  banks: Coastline | null,
): DepthReport {
  const samples = isArea ? route : sampleRoute(route, STEP_NM);
  const before = (i: number) => (isArea ? undefined : samples[i - 1]);
  const weights = samples.map((place, i) => {
    const last = before(i);
    return last ? distanceNm(last, place) : Number(isArea);
  });
  const whole = weights.reduce((sum, weight) => sum + weight, 0);
  const partWhere = (isPart: (place: RoutePoint, i: number) => boolean): PartOfRoute => {
    const flags = samples.map(isPart);
    const part = weights.reduce((sum, weight, i) => (flags[i] ? sum + weight : sum), 0);
    return {
      share: whole > 0 ? part / whole : 0,
      stretches: isArea ? [] : stretchesWhere(samples, (_, i) => flags[i] ?? false),
    };
  };
  const found = findChart ? samples.map(findChart) : [];
  const charted = isArea ? found : closeGaps(found, weights);
  return {
    noChart: partWhere((_, i) => charted[i] === 'none'),
    coarseChart: partWhere((_, i) => charted[i] === 'coarse'),
    banks: partWhere(
      (place, i) => banks !== null && !isOverWater(before(i) ?? place, place, banks),
    ),
    passesBermuda: samples.some((place) => distanceNm(place, BERMUDA) < BERMUDA_NM),
  };
}

async function loadCharts() {
  const bytes = await fetchBytes(`${CHARTS_FOLDER}coverage.json`, 'The list of charts');
  return chartFinder(JSON.parse(new TextDecoder().decode(bytes)) as Coverage);
}
