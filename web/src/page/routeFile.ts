/** The route as a file for a chart plotter, with legs that keep off the land. */

import { callOnce } from '../engine/engine';
import type { Route } from '../planning/plan';
import type { Position } from '../position';
import { messageOf } from '../warnings/checked';
import type { CourseChange } from './courseChanges';
import { toGpx, type RoutePoint } from './exports';

export interface RouteFile {
  gpx: string;
  /** Why the file has only the track. Empty if it has the route too. */
  notice: string;
}

const TRACK_ONLY = 'The file has only the track, and no route to steer by.';

export async function makeRouteFile(
  name: string,
  { track, touches }: Pick<Route, 'track' | 'touches'>,
  changes: CourseChange[],
  closedAreas: Position[][],
): Promise<RouteFile> {
  const trackOnly = (why: string) => ({
    gpx: toGpx(name, null, track),
    notice: `${TRACK_ONLY} ${why}`,
  });
  if (touches.length > 0) return trackOnly('The route touches land or a closed area.');
  const actions = new Map(changes.map(({ timeUnixS, action }) => [timeUnixS, action]));
  const last = track.length - 1;
  const corners = track.flatMap(({ timeUnixS }, i) =>
    i === last || actions.has(timeUnixS) ? [i] : [],
  );
  try {
    const points = await callOnce('clearCourse', { track, corners, closedAreas });
    const route = points.flatMap((i): RoutePoint[] => {
      const point = track[i];
      const action = i === last ? 'Arrive' : (actions.get(point?.timeUnixS ?? NaN) ?? 'Bend');
      return point ? [{ ...point, action }] : [];
    });
    return { gpx: toGpx(name, route, track), notice: '' };
  } catch (error) {
    return trackOnly(`Its legs could not be checked against land. ${messageOf(error)}`);
  }
}
