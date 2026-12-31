/** Finds water next to a place on land, where the engine refuses to start or finish. */

import { explainProblem } from '../engine/engineErrors';
import init, { Coastline } from '../engine/pkg/weather_router_web.js';
import wasmUrl from '../engine/pkg/weather_router_web_bg.wasm?url';
import { LandTiles, type LandTile } from '../land/landTiles';
import { boxAround } from '../passageArea';
import { distanceNm, type Position } from '../position';

/** Land this far around a place is loaded. engine/src/nearest_water.rs looks 4 miles far. */
const LAND_AROUND_NM = 5;

export interface Water extends Position {
  /** How far it is from the place that was asked for. The page tells the user if it is not 0. */
  movedNm: number;
}

/**
 * The place itself if a boat can sail from it. Otherwise the nearest open water with some room
 * around it, or null if there is none within 4 miles.
 */
export async function nearestWater(place: Position, landFolderUrl: string): Promise<Water | null> {
  const [files] = await Promise.all([
    new LandTiles(landFolderUrl).load(boxAround([place], LAND_AROUND_NM)),
    init({ module_or_path: wasmUrl }),
  ]);
  const { latDeg, lonDeg } = place;
  const coastline = readLand(files);
  try {
    const answer = coastline.nearest_water(JSON.stringify({ latDeg, lonDeg }));
    const water = JSON.parse(answer) as Position | null;
    return water && { ...water, movedNm: distanceNm(place, water) };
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
