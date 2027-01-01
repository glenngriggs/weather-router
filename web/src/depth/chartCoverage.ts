/** Which waters have a chart good enough to tell where it is shallow. From coverage.json. */

import type { FeatureCollection, MultiPolygon } from 'geojson';
import type { Position } from '../position';

/** The water where charts of one scale are the best, such as 80000 for 1:80,000. */
export type Coverage = FeatureCollection<MultiPolygon, { scale: number }>;

export type Charted = 'good' | 'coarse' | 'none';

/**
 * NOAA made its charts from 1:50,001 to 1:150,000 for sailing along the coast inside the reefs and
 * shoals, and those of smaller scale for sailing outside of them. So these can leave shoals out.
 */
export const COARSEST_SCALE = 150_000;

interface Shape {
  scale: number;
  rings: number[][][];
  westDeg: number;
  southDeg: number;
  eastDeg: number;
  northDeg: number;
}

/** Answers for one place after the other. */
export function chartFinder(coverage: Coverage): (place: Position) => Charted {
  const shapes = coverage.features.flatMap(({ properties: { scale }, geometry }) =>
    geometry.coordinates.map((rings) => shapeOf(scale, rings)),
  );
  return (place) => {
    const scales = shapes.flatMap((shape) => (holds(shape, place) ? [shape.scale] : []));
    if (scales.length === 0) return 'none';
    return Math.min(...scales) <= COARSEST_SCALE ? 'good' : 'coarse';
  };
}

function shapeOf(scale: number, rings: number[][][]): Shape {
  let [westDeg, southDeg, eastDeg, northDeg] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lonDeg = 0, latDeg = 0] of rings[0] ?? []) {
    westDeg = Math.min(westDeg, lonDeg);
    southDeg = Math.min(southDeg, latDeg);
    eastDeg = Math.max(eastDeg, lonDeg);
    northDeg = Math.max(northDeg, latDeg);
  }
  return { scale, rings, westDeg, southDeg, eastDeg, northDeg };
}

/** The shapes are cut at 180 degrees, so they can be taken as flat. */
function holds(shape: Shape, { latDeg, lonDeg }: Position): boolean {
  const { rings, westDeg, southDeg, eastDeg, northDeg } = shape;
  if (lonDeg < westDeg || lonDeg > eastDeg || latDeg < southDeg || latDeg > northDeg) return false;
  let isInside = false;
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const [fromLon = 0, fromLat = 0] = ring[i - 1] ?? [];
      const [toLon = 0, toLat = 0] = ring[i] ?? [];
      const passes = fromLat > latDeg !== toLat > latDeg;
      if (passes && lonDeg < fromLon + ((latDeg - fromLat) / (toLat - fromLat)) * (toLon - fromLon))
        isInside = !isInside;
    }
  }
  return isInside;
}

/** The outlines are good to about 100 meters, which can leave a gap this wide between two charts. */
const WIDEST_GAP_NM = 0.11;

/** The steps are the distances from the place before. */
export function closeGaps(charted: Charted[], stepsNm: number[]): Charted[] {
  const closed = [...charted];
  let last = -1;
  charted.forEach((here, i) => {
    if (here === 'none') return;
    // From the first place without a chart to the last one.
    const gapNm = stepsNm.slice(last + 2, i).reduce((sum, stepNm) => sum + stepNm, 0);
    if (last >= 0 && gapNm <= WIDEST_GAP_NM)
      closed.fill([charted[last], here].includes('coarse') ? 'coarse' : 'good', last + 1, i);
    last = i;
  });
  return closed;
}
