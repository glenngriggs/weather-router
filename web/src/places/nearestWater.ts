/** Tells land from water, and finds water next to a place on land, where no boat can start. */

import { explainProblem } from '../engine/engineErrors';
import init, { Coastline } from '../engine/pkg/weather_router_web.js';
import wasmUrl from '../engine/pkg/weather_router_web_bg.wasm?url';
import type { LandTile, LandTiles } from '../land/landTiles';
import { boxAround, lengthNm } from '../passageArea';
import { distanceNm, type Position } from '../position';

/** Land this far around a place is loaded. engine/src/nearest_water.rs looks 4 miles far. */
const LAND_AROUND_NM = 5;

const SAME_PLACE_NM = 0.01;
/** A way out of a harbor winds, but one around a cape is many times as long as straight across. */
const SHORT_WAY_NM = 1;
const MOST_DETOUR = 2;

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
 * Whether a boat at the place would sail to this water, and not to the other side of a cape or of a
 * barrier island. The land here is the one without shallow water.
 */
export async function isSameWater(
  place: Position,
  water: Position,
  land: LandTiles,
): Promise<boolean> {
  return withCoastline(place, land, (coastline) => {
    const start = waterNear(place, coastline);
    if (!start) return false;
    const straightNm = distanceNm(start, water);
    if (straightNm < SAME_PLACE_NM) return true;
    try {
      const ends = JSON.stringify({ start, finish: water });
      const way = JSON.parse(coastline.way_over_water(ends)) as Position[];
      return lengthNm(way) <= Math.max(SHORT_WAY_NM, MOST_DETOUR * straightNm);
    } catch {
      return false;
    }
  });
}

/** Water too close to the shore to sail from is not land. */
export async function isOnLand(place: Position, land: LandTiles): Promise<boolean> {
  return withCoastline(place, land, (coastline) => {
    const water = waterNear(place, coastline);
    if (!water) return true;
    if (water.movedNm === 0) return false;
    try {
      coastline.way_over_water(JSON.stringify({ start: place, finish: water }));
      return false;
    } catch (error) {
      return String(error).includes('the start is on land');
    }
  });
}

function waterNear(place: Position, coastline: Coastline): Water | null {
  const water = JSON.parse(coastline.nearest_water(JSON.stringify(place))) as Position | null;
  return water && { ...water, movedNm: distanceNm(place, water) };
}

async function withCoastline<T>(
  place: Position,
  land: LandTiles,
  read: (coastline: Coastline) => T,
): Promise<T> {
  const [files] = await Promise.all([
    land.load(boxAround([place], LAND_AROUND_NM)),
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
