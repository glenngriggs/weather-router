/** Tells land from water, and finds water next to a place on land, where no boat can start. */

import { explainProblem } from '../engine/engineErrors';
import init, { Coastline } from '../engine/pkg/weather_router_web.js';
import wasmUrl from '../engine/pkg/weather_router_web_bg.wasm?url';
import type { LandTile, LandTiles } from '../land/landTiles';
import { boxAround, lengthNm } from '../passageArea';
import { distanceNm, normalizeLonDeg, type Position } from '../position';

/** Land this far around a place is loaded. engine/src/nearest_water.rs looks 4 miles far. */
const LAND_AROUND_NM = 5;
/** The same for water that leads far, where it looks 10 miles far. */
const LAND_FAR_AROUND_NM = 11;

/** Less than this is only rounding. */
export const SAME_PLACE_NM = 0.01;
/** Water is the same water as far as the way out of a harbor or around a breakwater. */
const SHORT_WAY_NM = 0.5;
/** Any longer way has to be hardly longer than the straight line. */
const MOST_DETOUR = 1.2;
/** Next to an inlet the sea behind a barrier island is near too. Most islands are wider than this. */
const WIDEST_BREAKWATER_NM = 0.05;
/** How closely the straight line is looked at. */
const LOOK_EVERY_NM = 0.02;

export interface Water extends Position {
  /** How far it is from the place that was asked for. The page tells the user if it is not 0. */
  movedNm: number;
}

/**
 * The place itself if a boat can sail from it. Otherwise the nearest open water with some room
 * around it, or null if there is none within 4 miles.
 */
export async function nearestWater(place: Position, land: LandTiles): Promise<Water | null> {
  return withCoastline(place, land, (coastline) => waterNear(place, coastline));
}

/**
 * The same, but only water that leads 10 miles away. It is for an end of a passage from which there
 * is no way to the other. It loads more land, so nobody asks for it before that.
 */
export async function waterThatLeadsFar(place: Position, land: LandTiles): Promise<Water | null> {
  const read = (coastline: Coastline) =>
    readWater(place, coastline.nearest_water_that_leads_far(JSON.stringify(place)));
  return withCoastline(place, land, read, LAND_FAR_AROUND_NM);
}

/**
 * Whether a boat at the one would sail to the other, and not to the other side of a cape or of a
 * barrier island. Both are water on this land, which is the one without shallow water.
 */
export async function isSameWater(
  own: Position,
  other: Position,
  land: LandTiles,
): Promise<boolean> {
  return withCoastline(own, land, (coastline) => {
    const way = wayNm(own, other, coastline);
    if (typeof way !== 'number') return false;
    const straightNm = distanceNm(own, other);
    // Along a shore the line can cut many points that the way just clears.
    if (way - straightNm < SAME_PLACE_NM) return true;
    if (way > Math.max(SHORT_WAY_NM, MOST_DETOUR * straightNm)) return false;
    const looks = Math.max(1, Math.floor(straightNm / LOOK_EVERY_NM));
    const line = Array.from({ length: looks + 1 }, (_, i) => between(own, other, i / looks));
    const onLand = line.filter((here, i) => {
      const next = line[i + 1];
      return next && wayNm(here, next, coastline) === 'on land';
    });
    return (onLand.length / looks) * straightNm < WIDEST_BREAKWATER_NM;
  });
}

/** Water too close to the shore to sail from is not land. */
export async function isOnLand(place: Position, land: LandTiles): Promise<boolean> {
  return withCoastline(place, land, (coastline) => {
    const water = waterNear(place, coastline);
    if (!water) return true;
    if (water.movedNm === 0) return false;
    return wayNm(place, water, coastline) === 'on land';
  });
}

function waterNear(place: Position, coastline: Coastline): Water | null {
  return readWater(place, coastline.nearest_water(JSON.stringify(place)));
}

function readWater(place: Position, answer: string): Water | null {
  const water = JSON.parse(answer) as Position | null;
  return water && { ...water, movedNm: distanceNm(place, water) };
}

/** Over water, as the engine finds it. */
function wayNm(
  start: Position,
  finish: Position,
  coastline: Coastline,
): number | 'on land' | 'no way' {
  if (distanceNm(start, finish) < SAME_PLACE_NM) return 0;
  try {
    const way = coastline.way_over_water(JSON.stringify({ start, finish }));
    return lengthNm(JSON.parse(way) as Position[]);
  } catch (error) {
    return String(error).includes('the start is on land') ? 'on land' : 'no way';
  }
}

/** Good enough for a few miles. */
function between(from: Position, to: Position, share: number): Position {
  const eastDeg = normalizeLonDeg(to.lonDeg - from.lonDeg);
  return {
    latDeg: from.latDeg + share * (to.latDeg - from.latDeg),
    lonDeg: normalizeLonDeg(from.lonDeg + share * eastDeg),
  };
}

async function withCoastline<T>(
  place: Position,
  land: LandTiles,
  read: (coastline: Coastline) => T,
  aroundNm = LAND_AROUND_NM,
): Promise<T> {
  const [files] = await Promise.all([
    land.load(boxAround([place], aroundNm)),
    init({ module_or_path: wasmUrl }),
  ]);
  const coastline = readLand(files);
  try {
    return read(coastline);
  } finally {
    coastline.free();
  }
}

function readLand(files: LandTile[]): Coastline {
  try {
    return new Coastline(files);
  } catch (error) {
    throw new Error(explainProblem(error), { cause: error });
  }
}
