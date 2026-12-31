/** Makes a finished route small, for tables and ensembles that need hundreds of them. */

import { distanceNm, normalizeLonDeg, toRadians, type Position } from '../position';
import type { Averages, EngineRouteAnswer, RouteSketch, TrackPoint } from './engine';

/** At this many points a bend of 5 miles still shows on a passage of a week. */
const MOST_LINE_POINTS = 300;

export function sketchOf({ track, ...answer }: EngineRouteAnswer): RouteSketch {
  const step = Math.ceil(track.length / MOST_LINE_POINTS);
  const line = track
    .filter((_, i) => i % step === 0 || i === track.length - 1)
    .map(({ latDeg, lonDeg }) => ({ latDeg, lonDeg }));
  return { ...answer, line, averages: averagesOf(track) };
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
