/** Loads everything that a course needs: the land first, and the weather along the way. */

import type { Mark, CourseRequest, CourseWeather, WeatherFiles } from './engine';
import { landTiles } from '../land/landFolder';
import type { LandTiles } from '../land/landTiles';
import { areaAround, boxAround, longestHours } from '../passageArea';
import type { Position } from '../position';
import { loadCurrents } from '../water/currents';
import { loadWaves } from '../water/waves';
import { loadWind, type LoadedWind, type TimeSpan } from '../weather/bestWind';
import type { LatLonBox } from '../weather/cropping';
import { Coastline } from './pkg/weather_router_web.js';

const SECONDS_PER_HOUR = 3600;

interface Passage {
  tiles: WeatherFiles;
  area: LatLonBox;
  way: Position[];
  passesIsland: boolean;
}

export async function loadCourse(request: CourseRequest): Promise<CourseWeather> {
  const { points, firstDepartureUnixS, lastDepartureUnixS, daySail, leastDepth } = request;
  const land = landTiles(leastDepth);
  const { tiles, area, way, passesIsland } = await (daySail
    ? loadAround(points, daySail.reachNm, land)
    : findWay(points, land));
  const longestS = longestHours(way, passesIsland) * SECONDS_PER_HOUR;
  const untilUnixS = daySail?.untilUnixS ?? lastDepartureUnixS + longestS;
  const span: TimeSpan = { fromUnixS: firstDepartureUnixS, untilUnixS };
  // On a day sail the boat can go anywhere in the area.
  const { southDeg, westDeg, northDeg, eastDeg } = area;
  const waters = daySail
    ? [
        { latDeg: southDeg, lonDeg: westDeg },
        { latDeg: northDeg, lonDeg: eastDeg },
      ]
    : way;
  const [wind, current, waves] = await Promise.all([
    loadWind(request, area, span, Date.now() / 1000),
    orNothing('current', loadCurrents(area, span.fromUnixS, span.untilUnixS, waters)),
    orNothing('waves', loadWaves(area, span.fromUnixS, span.untilUnixS)),
  ]);
  return { landTiles: tiles, leastDepth, area, way, span, wind, current, waves };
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

async function loadAround(points: Position[], reachNm: number, land: LandTiles): Promise<Passage> {
  const area = boxAround(points, reachNm);
  const tiles = await land.load(area);
  return { tiles, area, way: points, passesIsland: false };
}

/**
 * The way around land decides which area to load. Land outside the area counts as water, so
 * the way is looked for again until all land around it is loaded.
 */
async function findWay(points: Mark[], land: LandTiles): Promise<Passage> {
  let way: Position[] = points;
  let passesIsland: boolean;
  for (;;) {
    const tiles = await land.load(areaAround(way, points));
    const coastline = new Coastline(tiles);
    ({ way, passesIsland } = wayPast(points, coastline));
    coastline.free();
    const area = areaAround(way, points);
    if (land.holds(area)) return { tiles, area, way, passesIsland };
  }
}

function wayPast(points: Mark[], coastline: Coastline) {
  const legs = points.slice(1).map((to, i) => {
    const from = points[i] ?? to;
    return { from, to, water: legOverWater(from, to, coastline) };
  });
  const way = legs.flatMap(({ from, to, water }, i) => {
    const leg = water ?? [from, to].map(({ latDeg, lonDeg }) => ({ latDeg, lonDeg }));
    return i === 0 ? leg : leg.slice(1);
  });
  return { way, passesIsland: legs.some(({ water }) => water === null) };
}

/** Null if a mark at one end is an island. The search itself finds out if the boat can get there. */
function legOverWater(from: Mark, to: Mark, coastline: Coastline): Position[] | null {
  try {
    const ends = JSON.stringify({ start: from, finish: to });
    return JSON.parse(coastline.way_over_water(ends)) as Position[];
  } catch (error) {
    if (from.side ?? to.side) return null;
    // The worker adds what to do about it.
    throw error instanceof Error ? error : new Error(String(error));
  }
}
