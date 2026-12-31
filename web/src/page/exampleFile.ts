/** How the example is stored, for the page that reads it and the script that writes it. */

import type { WindGrid } from '../chart/windGrid';
import type { Comparison, RouteAnswer } from '../planning/plan';
import type { Basis } from './answer.svelte';

export interface ExampleFile {
  madeUnixS: number;
  boatId: string;
  /** Without the wind files, and the speed table of the boat is a file of its own. */
  basis: Omit<Basis, 'boat'>;
  comparison: Comparison;
  wind: WindGrid;
}

/** The same once the boat is back in place. */
export interface Example extends Pick<ExampleFile, 'madeUnixS' | 'comparison' | 'wind'> {
  basis: Basis;
}

/** Keeps one of so many points, and the last one. In between the page draws a straight line. */
export function thinRoute<Route extends Pick<RouteAnswer, 'track' | 'markPoints'>>(
  route: Route,
  every: number,
): Route {
  const { track, markPoints } = route;
  return {
    ...route,
    track: track.filter((_, i) => i % every === 0 || i === track.length - 1),
    markPoints: markPoints.map((point) => Math.round(point / every)),
  };
}

/** For JSON.stringify. To 10 meters, and to a thousandth of everything else. */
export function roundNumbers(name: string, value: unknown): unknown {
  if (typeof value !== 'number') return value;
  const decimals = name === 'latDeg' || name === 'lonDeg' ? 4 : name.endsWith('UnixS') ? 0 : 3;
  return Number(value.toFixed(decimals));
}
