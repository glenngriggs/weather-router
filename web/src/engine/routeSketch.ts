/** Makes a finished route small, for tables and ensembles that need hundreds of them. */

import { furthestFromLeg } from '../geometry';
import { distanceNm, normalizeLonDeg, toRadians, type Position } from '../position';
import type { Averages, EngineRouteAnswer, RouteSketch, TrackPoint } from './engine';

/** About 20 meters. The line can cut a corner of the land by this much where the boat does not. */
const MOST_OFF_NM = 0.01;

export function sketchOf({ track, ...answer }: EngineRouteAnswer): RouteSketch {
  const last = track.length - 1;
  const line = [0, ...bendsBetween(track, 0, last), last].flatMap((i) => {
    const point = track[i];
    return point ? [{ latDeg: point.latDeg, lonDeg: point.lonDeg }] : [];
  });
  return { ...answer, line, averages: averagesOf(track) };
}

/** The points without which the line would be too far off. */
function bendsBetween(track: Position[], first: number, last: number): number[] {
  const { index, awayNm } = furthestFromLeg(track, first, last);
  if (awayNm <= MOST_OFF_NM) return [];
  return [...bendsBetween(track, first, index), index, ...bendsBetween(track, index, last)];
}

export function averagesOf(track: TrackPoint[]): Averages {
  let [seconds, windKn, currentHelpKn] = [0, 0, 0];
  track.slice(1).forEach((to, i) => {
    const from = track[i] ?? to;
    const legS = to.timeUnixS - from.timeUnixS;
    seconds += legS;
    windKn += legS * from.windKn;
    if (from.current && distanceNm(from, to) > 0) {
      const offCourseRad = toRadians(from.current.toDeg) - courseRad(from, to);
      currentHelpKn += legS * from.current.speedKn * Math.cos(offCourseRad);
    }
  });
  return { windKn: windKn / seconds, currentHelpKn: currentHelpKn / seconds };
}

/** Clockwise from north. Track points are too close together for the bend of the earth. */
function courseRad(from: Position, to: Position): number {
  const eastDeg = normalizeLonDeg(to.lonDeg - from.lonDeg) * Math.cos(toRadians(from.latDeg));
  return Math.atan2(eastDeg, to.latDeg - from.latDeg);
}
