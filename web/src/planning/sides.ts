/**
 * Groups routes into a few real choices, such as north side and south side.
 *
 * Each route becomes one point: the middle of all its miles. A route on the north side has its
 * middle further north, and tacks to and fro cancel out. The middles are measured across the
 * passage, because a beat near one end only moves them along it. A course that comes back to its
 * start has no such direction, so there they are measured where they differ most. Then they are
 * cut into the groups that hold together best.
 */

import { lengthNm } from '../passageArea';
import { distanceNm, normalizeLonDeg, toRadians, type Position } from '../position';

export interface Side {
  /** Such as "north side". */
  name: string;
  /** Positions in the list of routes. */
  routes: number[];
  /** The route nearest to the middle of the group. */
  typical: number;
  /** From the middle of this group to that of the nearest other one. Infinite if it is alone. */
  toNextNm: number;
}

const NM_PER_DEGREE = 60;
const MOST_SIDES = 3;
/**
 * Middles that are closer than this share of the passage are one choice. Our own number: routes
 * are at most about twice as far apart as their middles, so this is about 6 percent at the widest.
 */
const SMALLEST_GAP_SHARE = 0.03;
/** With start and finish closer than this share of the miles sailed, a course comes back. */
const COMES_BACK_SHARE = 0.5;
export const ONE_SIDE = 'same way';

/** From south to north, or from west to east. */
export function groupBySide(routes: Position[][]): Side[] {
  const middles = middlesOf(routes);
  const { along, names } = lineAt(angleAcross(routes) ?? angleOfSpread(middles));
  const sorted = middles.map((middle, route) => ({ route, at: along(middle) }));
  sorted.sort((a, b) => a.at - b.at);
  const smallestGapNm = SMALLEST_GAP_SHARE * Math.min(...routes.map(lengthNm));

  for (let count = Math.min(MOST_SIDES, routes.length); count > 1; count--) {
    const groups = split(sorted, count);
    const centers = groups.map(meanOf);
    const gaps = centers.slice(1).map((center, i) => center - (centers[i] ?? center));
    if (gaps.some((gapNm) => gapNm < smallestGapNm)) continue;
    const [low = '', high = ''] = names;
    const groupNames = count === MOST_SIDES ? [low, 'middle', high] : names;
    return groups.map((group, i) =>
      describe(group, groupNames[i] ?? '', Math.min(gaps[i - 1] ?? Infinity, gaps[i] ?? Infinity)),
    );
  }
  return [describe(sorted, ONE_SIDE, Infinity)];
}

/** The name of the side for each route, in order. */
export function sideNames(routes: Position[][]): string[] {
  const sides = groupBySide(routes);
  return routes.map((_, i) => sides.find((side) => side.routes.includes(i))?.name ?? ONE_SIDE);
}

type Point = [eastNm: number, northNm: number];

interface Placed {
  route: number;
  at: number;
}

/** Where the middle of the miles of each route is, seen from the start of the first one. */
function middlesOf(routes: Position[][]): Point[] {
  const origin = routes[0]?.[0] ?? { latDeg: 0, lonDeg: 0 };
  return routes.map((route) => {
    let [milesNm, eastDeg, northDeg] = [0, 0, 0];
    let lonDeg = normalizeLonDeg((route[0] ?? origin).lonDeg - origin.lonDeg);
    legsOf(route).forEach(([from, to]) => {
      const legNm = distanceNm(from, to);
      const legEastDeg = normalizeLonDeg(to.lonDeg - from.lonDeg);
      milesNm += legNm;
      eastDeg += legNm * (lonDeg + legEastDeg / 2);
      northDeg += legNm * ((from.latDeg + to.latDeg) / 2 - origin.latDeg);
      lonDeg += legEastDeg;
    });
    const latDeg = origin.latDeg + northDeg / milesNm;
    const nmPerLonDegree = NM_PER_DEGREE * Math.cos(toRadians(latDeg));
    return [(eastDeg / milesNm) * nmPerLonDegree, (northDeg / milesNm) * NM_PER_DEGREE];
  });
}

/** Square to the passage, counted from east to north. Null for a course that comes back. */
function angleAcross([route = [], ...others]: Position[][]): number | null {
  const [start, finish] = [route[0], route.at(-1)];
  if (!start || !finish) return null;
  const shortestNm = Math.min(...[route, ...others].map(lengthNm));
  if (distanceNm(start, finish) < COMES_BACK_SHARE * shortestNm) return null;
  const middleLatDeg = (start.latDeg + finish.latDeg) / 2;
  const east = normalizeLonDeg(finish.lonDeg - start.lonDeg) * Math.cos(toRadians(middleLatDeg));
  return Math.atan2(east, start.latDeg - finish.latDeg);
}

/** The direction in which points are spread the most. */
function angleOfSpread(points: Point[]): number {
  const [meanEast = 0, meanNorth = 0] = [0, 1].map(
    (axis) => points.reduce((sum, point) => sum + (point[axis] ?? 0), 0) / points.length,
  );
  let [eastEast, northNorth, eastNorth] = [0, 0, 0];
  for (const [east, north] of points) {
    const [x, y] = [east - meanEast, north - meanNorth];
    eastEast += x * x;
    northNorth += y * y;
    eastNorth += x * y;
  }
  return Math.atan2(2 * eastNorth, eastEast - northNorth) / 2;
}

/** A line to measure along, towards north or east, and what its two ends are called. */
function lineAt(angle: number) {
  const [toEast, toNorth] = [Math.cos(angle), Math.sin(angle)];
  const isNorthSouth = Math.abs(toNorth) > Math.abs(toEast);
  const sign = (isNorthSouth ? toNorth : toEast) < 0 ? -1 : 1;
  return {
    along: ([east, north]: Point) => sign * (east * toEast + north * toNorth),
    names: isNorthSouth ? ['south side', 'north side'] : ['west side', 'east side'],
  };
}

/** Cuts a sorted list so that the values in each group are as close together as possible. */
function split(sorted: Placed[], count: number): Placed[][] {
  if (count === 1) return [sorted];
  let best: { groups: Placed[][]; spread: number } | null = null;
  for (let cut = 1; cut <= sorted.length - count + 1; cut++) {
    const groups = [sorted.slice(0, cut), ...split(sorted.slice(cut), count - 1)];
    const spread = groups.reduce((sum, group) => sum + spreadOf(group), 0);
    if (!best || spread < best.spread) best = { groups, spread };
  }
  return best?.groups ?? [sorted];
}

function describe(group: Placed[], name: string, toNextNm: number): Side {
  const center = meanOf(group);
  const typical = group.reduce((nearest, placed) =>
    Math.abs(placed.at - center) < Math.abs(nearest.at - center) ? placed : nearest,
  );
  return { name, routes: group.map(({ route }) => route), typical: typical.route, toNextNm };
}

function meanOf(group: Placed[]): number {
  return group.reduce((sum, { at }) => sum + at, 0) / group.length;
}

function spreadOf(group: Placed[]): number {
  const mean = meanOf(group);
  return group.reduce((sum, { at }) => sum + (at - mean) ** 2, 0);
}

function legsOf(route: Position[]): [Position, Position][] {
  return route.slice(1).map((to, i) => [route[i] ?? to, to]);
}
