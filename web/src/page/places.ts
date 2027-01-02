/** From what a sailor types or clicks to a place the router can use. */

import { formatPosition, looksLikePosition, readPosition } from '../places/coordinates';
import { NOTHING_FOUND, findPlaces } from '../places/findPlaces';
import { CHARTED_DEPTHS, DEPTH_NAMES, offerLessDepth } from '../depth/depthNames';
import { landTiles, type LeastDepth } from '../land/landFolder';
import {
  SAME_PLACE_NM,
  isOnLand,
  isSameWater,
  nearestWater,
  waterThatLeadsFar,
  type Water,
} from '../places/nearestWater';
import { zoneAt } from '../format/times';
import { formatDistance } from '../format/units';
import { distanceNm, type Position } from '../position';

export interface Place extends Position {
  /** As it stands in the field. */
  label: string;
  zone: string;
  /** Said in bold if land is between the harbor of this name and the water that the boat got. */
  warning?: string;
}

export interface FoundWater {
  place: Place;
  /** Zero if it was on the water. */
  movedNm: number;
}

/** Harbors that the map has closed are mostly nearer than this to the water outside. */
const FURTHEST_OVER_LAND_NM = 0.5;
/** From Marathon in the Florida Keys it is 1.03 miles. */
const FURTHEST_OTHER_NM = 1.25;
const FAR_NM = 1;
const CLICK_ON_BOAT = 'Click on the chart where the boat is.';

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

/**
 * A boat starts and finishes on water that is deep enough. A name only stands for a town, and gets the
 * nearest water there is, with a warning if land is in between. A position says where the boat is, so
 * it is not moved across land, such as from a lagoon to the sea behind its beach. The exception is a
 * marina that the map has closed: out of that it is moved for up to half a mile, with the same warning.
 */
export async function moveToWater(place: Place, leastDepth: LeastDepth): Promise<FoundWater> {
  const own = await nearestWater(place, landTiles('off'));
  if (!own) {
    throw new Error(`There is no water within 4 miles of ${place.label}. ${CLICK_ON_BOAT}`);
  }
  const isClosed = await isShutIn(place, own);
  if (isClosed && own.movedNm > FURTHEST_OVER_LAND_NM && looksLikePosition(place.label)) {
    throw new Error(
      `The map shows no way out of the water at ${place.label}, and the nearest open water is ${formatDistance(own.movedNm)} away over land. ${CLICK_ON_BOAT}`,
    );
  }
  if (leastDepth === 'off') return moveTo(own, !isClosed, place, leastDepth);
  const { water, isSame } = await deepWater(own, place, leastDepth, nearestWater);
  return moveTo(water, isSame && !isClosed, place, leastDepth);
}

/** Water is only left for other water if no way leads there. On land there is no way to look for. */
async function isShutIn(place: Place, own: Water): Promise<boolean> {
  return own.movedNm > 0 && !(await isOnLand(place, landTiles('off')));
}

/**
 * The second choice for an end of a passage from which there is no way to the other: water that leads
 * far, by the same rules. Null if there is none, or if the end is there already.
 */
export async function moveToFarWater(
  asked: Place,
  found: Position,
  leastDepth: LeastDepth,
): Promise<FoundWater | null> {
  const [own, far] = await Promise.all([
    nearestWater(asked, landTiles('off')),
    waterThatLeadsFar(asked, landTiles(leastDepth)),
  ]);
  if (!own || !far) return null;
  const { water, isSame } = await deepWater(own, asked, leastDepth, waterThatLeadsFar);
  const isThere = distanceNm(found, water) < SAME_PLACE_NM;
  return isThere ? null : moveTo(water, isSame && !(await isShutIn(asked, own)), asked, leastDepth);
}

function moveTo(
  water: Position,
  isSame: boolean,
  place: Place,
  leastDepth: LeastDepth,
): FoundWater {
  const movedNm = distanceNm(place, water);
  const moved = { ...place, latDeg: water.latDeg, lonDeg: water.lonDeg };
  if (!isSame) {
    moved.warning = `${shortName(place)} moved ${formatDistance(movedNm)} to the nearest ${nameWater(leastDepth)}, on the other side of the land. The way there from the harbor is not in the route.`;
  }
  return { place: moved, movedNm };
}

function nameWater(leastDepth: LeastDepth): string {
  return `open water${leastDepth === 'off' ? '' : ` of ${DEPTH_NAMES[leastDepth]} or more`}`;
}

/** "Newport" */
function shortName({ label }: Place): string {
  return label.split(',')[0] ?? '';
}

/**
 * The nearest on this side of the land if there is any. Otherwise the nearest of all for a name, and
 * a sentence that says what to do for a position. Water that is deep enough for more is so here too,
 * and the nearest of that can be on this side if the nearest of all is not. Without it, a start that
 * is fine at 6 feet could be across the land at 3.
 */
async function deepWater(
  own: Position,
  place: Place,
  leastDepth: LeastDepth,
  findWater: typeof nearestWater,
): Promise<{ water: Position; isSame: boolean }> {
  const land = landTiles('off');
  const depths =
    leastDepth === 'off' ? [leastDepth] : CHARTED_DEPTHS.slice(CHARTED_DEPTHS.indexOf(leastDepth));
  for (const depth of depths) {
    const water = await findWater(own, landTiles(depth));
    const isMore = depth !== leastDepth;
    if (!water || (isMore && distanceNm(place, water) > FURTHEST_OTHER_NM)) break;
    if (await isSameWater(own, water, land)) return { water, isSame: true };
  }
  const water = await findWater(place, landTiles(leastDepth));
  const advice =
    leastDepth === 'off'
      ? CLICK_ON_BOAT
      : `Click on deeper water, or ${offerLessDepth(leastDepth)}.`;
  if (!water) {
    throw new Error(
      `The charts show no ${nameWater(leastDepth)} within 4 miles of ${place.label}. ${advice}`,
    );
  }
  const isSame = await isSameWater(own, water, land);
  if (!isSame && looksLikePosition(place.label)) {
    throw new Error(
      `The nearest ${nameWater(leastDepth)} is on the other side of the land from ${place.label}, or a long way around it. ${advice}`,
    );
  }
  return { water, isSame };
}

export async function lookAtMark(
  place: Place,
  leastDepth: LeastDepth,
): Promise<{ place: Place; isOnLand: boolean }> {
  return { place, isOnLand: await isOnLand(place, landTiles(leastDepth)) };
}

/**
 * "Newport moved 0.5 nm to the water, Block Island 0.7 nm." Empty if none was moved. Says so
 * plainly if one is no longer next to the place. One with a warning is left out.
 */
export function describeMoves(
  fields: { place: Place | null; movedNm: number; leastDepth: LeastDepth }[],
): string {
  const depth = fields.find(({ leastDepth }) => leastDepth !== 'off')?.leastDepth;
  const charted = depth ? `, ${DEPTH_NAMES[depth]} or deeper where there is a chart` : '';
  const moves = fields.flatMap(({ place, movedNm }) =>
    place && !place.warning && movedNm > 0
      ? [{ name: shortName(place), movedNm, by: formatDistance(movedNm) }]
      : [],
  );
  const words = moves.map(({ name, by }, i) =>
    i === 0 ? `${name} moved ${by} to the water` : `${name} ${by}`,
  );
  const far = moves.filter(({ movedNm }) => movedNm > FAR_NM).map(({ name }) => name);
  const warning =
    far.length > 0
      ? ` That is more than 1 nm from ${far.join(' and ')}, so look on the chart where the route begins and ends.`
      : '';
  return words.length > 0 ? `${words.join(', ')}${charted}.${warning}` : '';
}
