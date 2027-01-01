/** Keeps the straight lines between the course changes of a route off the land and the shallows. */

import { crossesArea, furthestFromLeg, sampleRoute } from '../geometry';
import { landTiles } from '../land/landFolder';
import { boxAround } from '../passageArea';
import { distanceNm, normalizeLonDeg, type Position } from '../position';
import type { ClearCourseRequest, TrackPoint } from './engine';
import { Coastline } from './pkg/weather_router_web.js';

/** Up to 3 miles, a way over water has corners only if something is in the way. */
const PIECE_NM = 2.9;
const LAND_AROUND_NM = 1;
/** Twice SAME_PLACE_NM in engine/src/route.rs, about 40 meters. */
const SHORTEST_LEG_NM = 0.02;
/** Less than a foot has no direction that could be trusted. */
const NO_LEG_NM = 0.0001;
const NM_PER_DEGREE = 60;

/** The track points to steer for, in order: those that were asked for, and more where it takes them. */
export async function clearCourse({
  track,
  corners,
  closedAreas,
  leastDepth,
}: ClearCourseRequest): Promise<number[]> {
  const coastline = new Coastline(
    await landTiles(leastDepth).load(boxAround(track, LAND_AROUND_NM)),
  );
  try {
    return splitLegs(track, corners, (from, to) => {
      const pieces = sampleRoute([from, to], PIECE_NM);
      return (
        !closedAreas.some((area) => crossesArea(from, to, area)) &&
        pieces.slice(1).every((next, i) => isOverWater(pieces[i] ?? from, next, coastline))
      );
    });
  } finally {
    coastline.free();
  }
}

/** For up to 3 miles. Both ends can be the same. */
export function isOverWater(start: Position, finish: Position, coastline: Coastline): boolean {
  try {
    const ends = JSON.stringify({ start, finish: atLeastApart(start, finish) });
    const way = JSON.parse(coastline.way_over_water(ends)) as unknown[];
    return way.length === 2;
  } catch {
    // One of the ends is on land, or no way leads to the other.
    return false;
  }
}

/** The engine finds no way between two ends that are so close, so a short step is made longer. */
function atLeastApart(start: Position, finish: Position): Position {
  const apartNm = distanceNm(start, finish);
  if (apartNm >= SHORTEST_LEG_NM) return finish;
  if (apartNm < NO_LEG_NM)
    return { ...start, latDeg: start.latDeg + SHORTEST_LEG_NM / NM_PER_DEGREE };
  const longer = SHORTEST_LEG_NM / apartNm;
  return {
    latDeg: start.latDeg + longer * (finish.latDeg - start.latDeg),
    lonDeg: normalizeLonDeg(start.lonDeg + longer * normalizeLonDeg(finish.lonDeg - start.lonDeg)),
  };
}

/**
 * Splits each leg at the track point furthest from it until it is clear. A single step of the track
 * needs no look, because the engine has sailed it.
 */
export function splitLegs(
  track: TrackPoint[],
  corners: number[],
  isClear: (from: TrackPoint, to: TrackPoint) => boolean,
): number[] {
  const between = (first: number, last: number): number[] => {
    const [from, to] = [track[first], track[last]];
    if (!from || !to || last - first < 2 || isClear(from, to)) return [];
    const middle = furthestFromLeg(track, first, last).index;
    return [...between(first, middle), middle, ...between(middle, last)];
  };
  return corners.flatMap((corner, i) => [corner, ...between(corner, corners[i + 1] ?? corner)]);
}
