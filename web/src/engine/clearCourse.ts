/** Keeps the straight lines between the course changes of a route off the land. */

import { crossesArea, furthestFromLeg, sampleRoute } from '../geometry';
import { LAND_FOLDER } from '../land/landFolder';
import { LandTiles } from '../land/landTiles';
import { boxAround } from '../passageArea';
import type { Position } from '../position';
import type { ClearCourseRequest, TrackPoint } from './engine';
import { Coastline } from './pkg/weather_router_web.js';

/** Up to 3 miles, a way over water has corners only if something is in the way. */
const PIECE_NM = 2.9;
const LAND_AROUND_NM = 1;

/** The track points to steer for, in order: those that were asked for, and more where it takes them. */
export async function clearCourse({
  track,
  corners,
  closedAreas,
}: ClearCourseRequest): Promise<number[]> {
  const coastline = new Coastline(
    await new LandTiles(LAND_FOLDER).load(boxAround(track, LAND_AROUND_NM)),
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

function isOverWater(start: Position, finish: Position, coastline: Coastline): boolean {
  try {
    const way = JSON.parse(
      coastline.way_over_water(JSON.stringify({ start, finish })),
    ) as unknown[];
    return way.length === 2;
  } catch {
    // One of the ends is on land, or no way leads to the other.
    return false;
  }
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
