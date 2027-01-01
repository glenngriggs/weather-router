/** From what a sailor types or clicks to a place the router can use. */

import { formatPosition, looksLikePosition, readPosition } from '../places/coordinates';
import { NOTHING_FOUND, findPlaces } from '../places/findPlaces';
import { LAND_FOLDER } from '../land/landFolder';
import { isOnLand, nearestWater } from '../places/nearestWater';
import { zoneAt } from '../format/times';
import { formatDistance } from '../format/units';
import type { Position } from '../position';

export interface Place extends Position {
  /** As it stands in the field. */
  label: string;
  zone: string;
}

export interface FoundWater {
  place: Place;
  /** Zero if it was on the water. */
  movedNm: number;
}

/** Takes the best match. Throws a sentence if there is none. */
export async function readPlace(text: string): Promise<Place> {
  if (looksLikePosition(text)) return placeAt(readPosition(text));
  const [found] = await findPlaces(text);
  if (!found) throw new Error(NOTHING_FOUND);
  return found;
}

/** A place that was clicked on the chart. */
export function placeAt(position: Position): Place {
  return { ...position, label: formatPosition(position), zone: zoneAt(position) };
}

/** A boat starts and finishes on water. */
export async function moveToWater(place: Place): Promise<FoundWater> {
  const water = await nearestWater(place, LAND_FOLDER);
  if (!water) {
    throw new Error(
      `There is no water within 4 miles of ${place.label}. Click on the chart where the boat is.`,
    );
  }
  const { latDeg, lonDeg, movedNm } = water;
  return { place: { ...place, latDeg, lonDeg }, movedNm };
}

export async function lookAtMark(place: Place): Promise<{ place: Place; isOnLand: boolean }> {
  return { place, isOnLand: await isOnLand(place, LAND_FOLDER) };
}

/** "Newport moved 0.5 nm to open water, Block Island 0.7 nm." Empty if none was moved. */
export function describeMoves(fields: { place: Place | null; movedNm: number }[]): string {
  const moves = fields.flatMap(({ place, movedNm }) =>
    place && movedNm > 0
      ? [{ name: place.label.split(',')[0] ?? '', by: formatDistance(movedNm) }]
      : [],
  );
  const words = moves.map(({ name, by }, i) =>
    i === 0 ? `${name} moved ${by} to open water` : `${name} ${by}`,
  );
  return words.length > 0 ? `${words.join(', ')}.` : '';
}
