/** How the example is stored, for the page that reads it and the script that writes it. */

import type { WindGrid } from '../chart/windGrid';
import type { ChartWind } from '../chart/windMap';
import type { Comparison, RouteAnswer } from '../planning/plan';
import type { Basis } from './answer.svelte';

/** Null where no model has wind. */
type PackedGrid = Omit<WindGrid, 'speedsKn' | 'fromDeg'> & {
  speeds: (number | null)[];
  directions: (number | null)[];
};

export interface ExampleFile {
  madeUnixS: number;
  boatId: string;
  /** Without the wind files, and the speed table of the boat is a file of its own. */
  basis: Omit<Basis, 'boat'>;
  comparison: Comparison;
  /** Packed, so that a finer grid does not make the file much larger. */
  wind: { near: PackedGrid; far: PackedGrid };
}

/** The same once the boat is back in place. */
export interface Example extends Pick<ExampleFile, 'madeUnixS' | 'comparison'> {
  wind: ChartWind;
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

/** Steps this small are more than the eye can see on the chart. */
const SPEED_STEP_KN = 0.2;
const DIRECTION_STEP_DEG = 10;

/**
 * In whole steps, and each as the difference to the one before. Those are short numbers. A speed
 * stays in its step of the shading: it is rounded down here, and unpacked in the middle.
 */
export function packWind({ speedsKn, fromDeg, ...grid }: WindGrid): PackedGrid {
  const pack = (values: Float32Array, step: number) => {
    let last = 0;
    return Array.from(values, (value) => {
      if (Number.isNaN(value)) return null;
      const before = last;
      last = Math.floor(value / step);
      return last - before;
    });
  };
  return {
    ...grid,
    speeds: pack(speedsKn, SPEED_STEP_KN),
    directions: pack(fromDeg, DIRECTION_STEP_DEG),
  };
}

export function unpackWind({ speeds, directions, ...grid }: PackedGrid): WindGrid {
  const unpack = (steps: (number | null)[], step: number) => {
    let sum = 0;
    return Float32Array.from(steps, (one) => (one === null ? NaN : (sum += one) * step + step / 2));
  };
  return {
    ...grid,
    speedsKn: unpack(speeds, SPEED_STEP_KN),
    fromDeg: unpack(directions, DIRECTION_STEP_DEG),
  };
}

/** For JSON.stringify. To 10 meters, and to a thousandth of everything else. */
export function roundNumbers(name: string, value: unknown): unknown {
  if (typeof value !== 'number') return value;
  const decimals = name === 'latDeg' || name === 'lonDeg' ? 4 : name.endsWith('UnixS') ? 0 : 3;
  return Number(value.toFixed(decimals));
}
