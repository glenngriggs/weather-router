/** What happens on a finished route at one moment. */

import type { TrackPoint } from '../engine/engine';
import { normalizeLonDeg, type Position } from '../position';

/** The boat at this time. Before the start it is at the start, after the finish at the finish. */
export function pointAt(track: TrackPoint[], unixS: number): TrackPoint {
  const [first, last] = [track[0], track.at(-1)];
  if (!first || !last) throw new Error('This route has no points.');
  if (unixS <= first.timeUnixS) return first;
  if (unixS >= last.timeUnixS) return last;
  const next = indexAfter(track, unixS);
  const [from, to] = [track[next - 1] ?? first, track[next] ?? last];
  const share = (unixS - from.timeUnixS) / (to.timeUnixS - from.timeUnixS);
  return {
    ...(share < 0.5 ? from : to),
    timeUnixS: unixS,
    latDeg: from.latDeg + share * (to.latDeg - from.latDeg),
    lonDeg: normalizeLonDeg(from.lonDeg + share * normalizeLonDeg(to.lonDeg - from.lonDeg)),
  };
}

/** The first point later than this time. The track is in order, so half of it goes each round. */
function indexAfter(track: TrackPoint[], unixS: number): number {
  let [low, high] = [0, track.length - 1];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((track[middle]?.timeUnixS ?? Infinity) > unixS) high = middle;
    else low = middle + 1;
  }
  return low;
}

/** The true wind angle from the bow, below zero if the wind comes over the port side. */
export function windAngleDeg({
  windFromDeg,
  headingDeg,
}: Pick<TrackPoint, 'windFromDeg' | 'headingDeg'>): number {
  return normalizeLonDeg(windFromDeg - headingDeg);
}

/** "136 port". Straight ahead and straight behind have no side. */
export function formatWindAngle(angleDeg: number): string {
  const size = Math.round(Math.abs(angleDeg));
  if (size === 0 || size === 180) return String(size);
  return `${size} ${angleDeg < 0 ? 'port' : 'stbd'}`;
}

export function strongestWind<Point extends { windKn: number }>(track: Point[]): Point {
  return track.reduce((worst, point) => (point.windKn > worst.windKn ? point : worst));
}

/** If not, the real highest gust can be in a part without one, and has to be called a known one. */
export function knowsAllGusts(track: Pick<TrackPoint, 'gustKn'>[]): boolean {
  return track.every(({ gustKn }) => gustKn !== null);
}

/** The point next to a place on the chart. */
export function nearestTrackPoint(track: TrackPoint[], place: Position): TrackPoint {
  const shrink = Math.cos((place.latDeg * Math.PI) / 180);
  const away = (point: TrackPoint) =>
    Math.hypot(point.latDeg - place.latDeg, normalizeLonDeg(point.lonDeg - place.lonDeg) * shrink);
  return track.reduce((nearest, point) => (away(point) < away(nearest) ? point : nearest));
}
