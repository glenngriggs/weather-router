/** Says where on the chart something is, by a place that sailors know. */

import { fetchJson } from '../fetchJson';
import { formatDistance } from '../format/units';
import { formatPosition } from '../places/coordinates';
import placesUrl from '../places/places.json?url';
import { distanceNm, normalizeLonDeg, toRadians, type Position } from '../position';

export interface NamedPlace extends Position {
  name: string;
  /** See `importance` in findPlaces.ts. */
  importance: number;
}

/** The part of a region in places.json that is needed here. */
interface Region {
  places: [name: string, latDeg: number, lonDeg: number, importance: number, zone?: string][];
}

/** Beyond this a name tells less than the position. */
const FURTHEST_NM = 40;
const AT_THE_PLACE_NM = 1;
/** A place with twice as many people is still named from this much further away. */
const NM_PER_IMPORTANCE = 1.5;
/** How the list marks islands that are under water by now. */
const GONE = '(historical)';
const DEGREES_PER_NM = 1 / 60;
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

export async function loadNamedPlaces(): Promise<NamedPlace[]> {
  const regions = (await fetchJson(placesUrl, 'The list of places')) as Region[];
  return regions
    .flatMap(({ places }) => places)
    .filter(([name]) => !name.endsWith(GONE))
    .map(([name, latDeg, lonDeg, importance]) => ({ name, latDeg, lonDeg, importance }));
}

/** "8.2 nm SW of Ludington", or the position far from any place. */
export function describeNear(places: NamedPlace[], position: Position): string {
  const latsDeg = FURTHEST_NM * DEGREES_PER_NM;
  let best: { place: NamedPlace; awayNm: number; score: number } | null = null;
  for (const place of places) {
    // Most places are far away, and this is much quicker than the distance.
    if (Math.abs(place.latDeg - position.latDeg) > latsDeg) continue;
    const awayNm = distanceNm(position, place);
    const score = awayNm - NM_PER_IMPORTANCE * place.importance;
    if (awayNm <= FURTHEST_NM && score < (best?.score ?? Infinity)) best = { place, awayNm, score };
  }
  if (!best) return formatPosition(position);
  const { place, awayNm } = best;
  if (awayNm < AT_THE_PLACE_NM) return `at ${place.name}`;
  return `${formatDistance(awayNm)} ${compassPoint(place, position)} of ${place.name}`;
}

function compassPoint(from: Position, to: Position): string {
  const east = normalizeLonDeg(to.lonDeg - from.lonDeg) * Math.cos(toRadians(from.latDeg));
  const degrees = (Math.atan2(east, to.latDeg - from.latDeg) * 180) / Math.PI;
  return COMPASS[(Math.round(degrees / 45) + 8) % 8] ?? '';
}
