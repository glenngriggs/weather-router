/** Where the boat can be and when, in steps so small that no warning is passed over. */

import { sampleRoute, type RoutePoint } from '../geometry';
import { toRadians, type Position } from '../position';

/** The area of a day sail. The boat can be at each of these places at any time in between. */
export interface RoamedArea {
  places: Position[];
  fromUnixS: number;
  untilUnixS: number;
}

export type Whereabouts = RoutePoint[] | RoamedArea;

/** `timeUnixS` is the first time the boat can be there. On a route it is also the last one. */
export interface Sample extends RoutePoint {
  untilUnixS: number;
}

/**
 * On a route, a sample comes each `routeNm` miles. In an area, one place stands for a square with
 * sides of `areaNm` miles, so it is at most 1.5 times that far from any other place in there.
 */
export interface Steps {
  routeNm: number;
  areaNm: number;
}

const NM_PER_DEGREE = 60;

export function takeSamples(where: Whereabouts, { routeNm, areaNm }: Steps): Sample[] {
  if (Array.isArray(where)) {
    return sampleRoute(where, routeNm).map((point) => ({ ...point, untilUnixS: point.timeUnixS }));
  }
  const { places, fromUnixS, untilUnixS } = where;
  const squareOf = ({ latDeg, lonDeg }: Position) => {
    const row = Math.floor((latDeg * NM_PER_DEGREE) / areaNm);
    // All squares of a row are equally wide.
    const rowLatDeg = (row * areaNm) / NM_PER_DEGREE;
    const nmPerLonDegree = NM_PER_DEGREE * Math.cos(toRadians(rowLatDeg));
    return `${row} ${Math.floor((lonDeg * nmPerLonDegree) / areaNm)}`;
  };
  const bySquare = new Map(places.map((place) => [squareOf(place), place]));
  return [...bySquare.values()].map(({ latDeg, lonDeg }) => ({
    latDeg,
    lonDeg,
    timeUnixS: fromUnixS,
    untilUnixS,
  }));
}
