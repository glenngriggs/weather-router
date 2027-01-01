/** Distances and areas on a chart, near enough to flat for the few miles they are used for. */

import type { Geometry } from 'geojson';
import { distanceNm, normalizeLonDeg, toRadians, type Position } from './position';

export interface RoutePoint extends Position {
  timeUnixS: number;
}

/** Corners as longitude and latitude. The last one joins the first. */
export type Ring = [lonDeg: number, latDeg: number][];

/** Outlines and holes together. A place inside an odd number of them is in the area. */
export type Area = Ring[];

const NM_PER_DEGREE = 60;

/** Points along the route, no further apart than this. The legs are straight on the chart. */
export function sampleRoute(route: RoutePoint[], stepNm: number): RoutePoint[] {
  const start = route[0];
  if (!start) throw new Error('A route needs at least one place.');
  return [
    { latDeg: start.latDeg, lonDeg: start.lonDeg, timeUnixS: start.timeUnixS },
    ...route.slice(1).flatMap((to, i) => {
      const from = route[i] ?? to;
      const steps = Math.max(1, Math.ceil(distanceNm(from, to) / stepNm));
      const eastDeg = normalizeLonDeg(to.lonDeg - from.lonDeg);
      return Array.from({ length: steps }, (_, step) => {
        const share = (step + 1) / steps;
        return {
          latDeg: from.latDeg + share * (to.latDeg - from.latDeg),
          lonDeg: normalizeLonDeg(from.lonDeg + share * eastDeg),
          timeUnixS: from.timeUnixS + share * (to.timeUnixS - from.timeUnixS),
        };
      });
    }),
  ];
}

/** The rings of a GeoJSON polygon, or of several. Map services send null for a lost shape. */
export function areaOf(geometry: Geometry | null): Area {
  const polygons =
    geometry?.type === 'MultiPolygon'
      ? geometry.coordinates
      : geometry?.type === 'Polygon'
        ? [geometry.coordinates]
        : [];
  const rings = polygons.flat().map(followRing);
  // Nothing is ever near an empty area, so a warning for it would vanish.
  if (rings.length === 0) throw new Error('An area on a map of the weather service has no shape.');
  return rings;
}

/** Lets longitudes run on past 180 degrees, so that the date line does not tear a ring apart. */
function followRing(corners: number[][]): Ring {
  let lonDeg = corners[0]?.[0] ?? 0;
  return corners.map(([nextLonDeg = 0, latDeg = 0]) => {
    lonDeg += normalizeLonDeg(nextLonDeg - lonDeg);
    return [lonDeg, latDeg];
  });
}

/** 0 inside the area. */
export function distanceToAreaNm(place: Position, area: Area): number {
  let isInside = false;
  let nearestNm = Infinity;
  for (const ring of area) {
    const corners = seenFrom(place, ring);
    for (const [i, [x, y]] of corners.entries()) {
      const [previousX, previousY] = corners.at(i - 1) ?? [x, y];
      const goesPast = y > 0 !== previousY > 0;
      if (goesPast && x - (y * (previousX - x)) / (previousY - y) > 0) isInside = !isInside;
      nearestNm = Math.min(nearestNm, distanceToLegNm([previousX, previousY], [x, y]));
    }
  }
  return isInside ? 0 : nearestNm;
}

export function distanceToWayNm(place: Position, way: Position[]): number {
  const corners = seenFrom(
    place,
    way.map(({ lonDeg, latDeg }): [number, number] => [lonDeg, latDeg]),
  );
  return corners.reduce(
    (nearestNm, corner, i) =>
      Math.min(nearestNm, distanceToLegNm(corners[Math.max(0, i - 1)] ?? corner, corner)),
    Infinity,
  );
}

type Offset = [eastNm: number, northNm: number];

/** Miles east and north of the place. The line starts on the near side of the earth. */
function seenFrom(place: Position, line: [lonDeg: number, latDeg: number][]): Offset[] {
  const nmPerLonDegree = NM_PER_DEGREE * Math.cos(toRadians(place.latDeg));
  let lonDeg = line[0]?.[0] ?? 0;
  let eastDeg = normalizeLonDeg(lonDeg - place.lonDeg);
  return line.map(([nextLonDeg, latDeg]) => {
    eastDeg += normalizeLonDeg(nextLonDeg - lonDeg);
    lonDeg = nextLonDeg;
    return [eastDeg * nmPerLonDegree, (latDeg - place.latDeg) * NM_PER_DEGREE];
  });
}

/** From the place at 0, 0 to the nearest point between two others. */
function distanceToLegNm([fromX, fromY]: Offset, [toX, toY]: Offset): number {
  const [alongX, alongY] = [toX - fromX, toY - fromY];
  const lengthSquared = alongX ** 2 + alongY ** 2;
  const share = lengthSquared === 0 ? 0 : -(fromX * alongX + fromY * alongY) / lengthSquared;
  const nearest = Math.min(1, Math.max(0, share));
  return Math.hypot(fromX + nearest * alongX, fromY + nearest * alongY);
}

/** The place between two others of a line that is furthest from the straight way between them. */
export function furthestFromLeg(
  line: Position[],
  first: number,
  last: number,
): { index: number; awayNm: number } {
  const [from, to] = [line[first], line[last]];
  // If all are on the leg, any of them will do.
  let furthest = { index: Math.floor((first + last) / 2), awayNm: 0 };
  if (!from || !to) return furthest;
  for (let index = first + 1; index < last; index++) {
    const place = line[index];
    const awayNm = place ? distanceToWayNm(place, [from, to]) : 0;
    if (awayNm > furthest.awayNm) furthest = { index, awayNm };
  }
  return furthest;
}

/** Whether a leg goes over the edge of an area that is given by its corners. */
export function crossesArea(from: Position, to: Position, corners: Position[]): boolean {
  const ring = [...corners, ...corners.slice(0, 1)].map(({ lonDeg, latDeg }): Ring[number] => [
    lonDeg,
    latDeg,
  ]);
  const [end = [0, 0]] = seenFrom(from, [[to.lonDeg, to.latDeg]]);
  const edge = seenFrom(from, ring);
  return edge.slice(1).some((corner, i) => {
    const before = edge[i] ?? corner;
    return (
      turnsLeft([0, 0], end, before) !== turnsLeft([0, 0], end, corner) &&
      turnsLeft(before, corner, [0, 0]) !== turnsLeft(before, corner, end)
    );
  });
}

/** The smallest area without dents around all these corners. */
export function hullAround(corners: Ring): Ring {
  const sorted = followRing(corners).toSorted(
    ([aLon, aLat], [bLon, bLat]) => aLon - bLon || aLat - bLat,
  );
  return [...halfHull(sorted), ...halfHull(sorted.toReversed())];
}

/** One side of the hull, without its last corner, which the other side starts with. */
function halfHull(corners: Ring): Ring {
  const side: Ring = [];
  for (const corner of corners) {
    while (side.length > 1 && !turnsLeft(side.at(-2), side.at(-1), corner)) side.pop();
    side.push(corner);
  }
  return side.slice(0, -1);
}

function turnsLeft(a: Ring[number] = [0, 0], b: Ring[number] = [0, 0], c: Ring[number]): boolean {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
}

/** Whether a place is inside an area that is given by its corners. */
export function isInside(place: Position, corners: Position[]): boolean {
  const ring = corners.map(({ lonDeg, latDeg }): [number, number] => [lonDeg, latDeg]);
  return distanceToAreaNm(place, [ring]) === 0;
}
