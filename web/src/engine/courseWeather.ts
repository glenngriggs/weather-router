/** Loads everything that a course needs: the land first, and the weather along the way. */

import type { Mark, CourseRequest, CourseWeather, WeatherFiles } from './engine';
import { LandTiles } from '../land/landTiles';
import { areaAround, boxAround, lengthNm } from '../passageArea';
import type { Position } from '../position';
import { loadCurrents } from '../water/currents';
import { loadWaves } from '../water/waves';
import { loadWind, type LoadedWind, type TimeSpan } from '../weather/bestWind';
import type { LatLonBox } from '../weather/cropping';
import { Coastline } from './pkg/weather_router_web.js';

const LAND_FOLDER = `${import.meta.env.BASE_URL}map/land/`;
const SECONDS_PER_HOUR = 3600;
/** Wind is loaded for a passage at this speed, plus a day. Few passages take longer. */
const SLOW_PASSAGE_KN = 4;
const SPARE_HOURS = 24;

interface Passage {
  landTiles: WeatherFiles;
  area: LatLonBox;
  way: Position[];
}

export async function loadCourse(request: CourseRequest): Promise<CourseWeather> {
  const { points, windSource, firstDepartureUnixS, lastDepartureUnixS, daySail } = request;
  const { landTiles, area, way } = await (daySail
    ? loadAround(points, daySail.reachNm)
    : findWay(points));
  const longestS = (lengthNm(way) / SLOW_PASSAGE_KN + SPARE_HOURS) * SECONDS_PER_HOUR;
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
    loadWind(windSource, area, span, Date.now() / 1000),
    orNothing('current', loadCurrents(area, span.fromUnixS, span.untilUnixS, waters)),
    orNothing('waves', loadWaves(area, span.fromUnixS, span.untilUnixS)),
  ]);
  return { landTiles, area, way, span, wind, current, waves };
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

async function loadAround(points: Position[], reachNm: number): Promise<Passage> {
  const area = boxAround(points, reachNm);
  return { landTiles: await new LandTiles(LAND_FOLDER).load(area), area, way: points };
}

/**
 * The way around land decides which area to load. Land outside the area counts as water, so
 * the way is looked for again until all land around it is loaded.
 */
async function findWay(points: Mark[]): Promise<Passage> {
  const land = new LandTiles(LAND_FOLDER);
  let way: Position[] = points;
  for (;;) {
    const landTiles = await land.load(areaAround(way, points));
    const coastline = new Coastline(landTiles);
    way = wayPast(points, coastline);
    coastline.free();
    const area = areaAround(way, points);
    if (land.holds(area)) return { landTiles, area, way };
  }
}

function wayPast(points: Mark[], coastline: Coastline): Position[] {
  const legs = points.slice(1).map((to, i) => legOverWater(points[i] ?? to, to, coastline));
  return legs.flatMap((leg, i) => (i === 0 ? leg : leg.slice(1)));
}

function legOverWater(from: Mark, to: Mark, coastline: Coastline): Position[] {
  try {
    const ends = JSON.stringify({ start: from, finish: to });
    return JSON.parse(coastline.way_over_water(ends)) as Position[];
  } catch (error) {
    // A mark to go around can be an island. The way only says what to load, so a straight line
    // will do. The search itself finds out whether the boat can get there.
    if (from.side ?? to.side) return [from, to].map(({ latDeg, lonDeg }) => ({ latDeg, lonDeg }));
    // The worker adds what to do about it.
    throw error instanceof Error ? error : new Error(String(error));
  }
}
