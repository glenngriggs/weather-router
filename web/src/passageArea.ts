import { distanceNm, normalizeLonDeg, toRadians, type Position } from './position';
import type { LatLonBox } from './weather/cropping';

const NM_PER_DEGREE = 60;
/** The best route may bend this far out, compared with the distance. */
const MARGIN_SHARE = 0.3;
const SMALLEST_MARGIN_NM = 60;
const HIGHEST_LAT_DEG = 85;

/**
 * The area to load weather and land for. The way is a list of places, from start to finish. On a
 * course with marks the longest leg between two of its points decides how much room it gets.
 */
export function areaAround(way: Position[], course = Object.values(endsOf(way))): LatLonBox {
  const legsNm = course.slice(1).map((to, i) => distanceNm(course[i] ?? to, to));
  return boxAround(way, Math.max(SMALLEST_MARGIN_NM, MARGIN_SHARE * Math.max(...legsNm)));
}

export function boxAround(way: Position[], marginNm: number): LatLonBox {
  const { start } = endsOf(way);
  const marginLatDeg = marginNm / NM_PER_DEGREE;
  const latsDeg = way.map(({ latDeg }) => latDeg);
  const southDeg = Math.max(-HIGHEST_LAT_DEG, Math.min(...latsDeg) - marginLatDeg);
  const northDeg = Math.min(HIGHEST_LAT_DEG, Math.max(...latsDeg) + marginLatDeg);
  const farthestLatDeg = Math.max(Math.abs(southDeg), Math.abs(northDeg));
  const marginLonDeg = marginLatDeg / Math.cos(toRadians(farthestLatDeg));

  // Counted from the start and leg by leg, so that the date line is nothing special.
  let eastOfStartDeg = 0;
  const lonsDeg = way.map(({ lonDeg }, i) => {
    eastOfStartDeg += normalizeLonDeg(lonDeg - (way[i - 1]?.lonDeg ?? lonDeg));
    return eastOfStartDeg;
  });
  const westernDeg = Math.min(...lonsDeg) - marginLonDeg;
  const widthDeg = Math.max(...lonsDeg) + marginLonDeg - westernDeg;
  if (widthDeg >= 360) return { southDeg, northDeg, westDeg: -180, eastDeg: 180 };
  const westDeg = normalizeLonDeg(start.lonDeg + westernDeg);
  return { southDeg, northDeg, westDeg, eastDeg: normalizeLonDeg(westDeg + widthDeg) };
}

function endsOf(way: Position[]) {
  const [start, finish] = [way[0], way.at(-1)];
  if (!start || !finish) throw new Error('A passage needs a start and a finish.');
  return { start, finish };
}

export function lengthNm(way: Position[]): number {
  return way.slice(1).reduce((sum, to, i) => sum + distanceNm(way[i] ?? to, to), 0);
}
