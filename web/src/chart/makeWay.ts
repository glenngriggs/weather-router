/** Finds room for a label on the chart, next to the boat and inside the edges. */

export interface Box {
  /** From the place of the label to the middle of the boat. */
  eastPx: number;
  downPx: number;
}

/** From the middle of the boat to its bow, with its outline. */
const BOAT_PX = 14;
const HALF_LINE_PX = 10;
/** From the place to the first letter, as in styles.css. */
const LABEL_FROM_PX = 12;

/** On the other side if the edge of the chart would cut the words, and not there. */
export function fitsOnLeft(
  { fromLeftPx, chartPx }: { fromLeftPx: number; chartPx: number },
  widthPx: number,
  isLeftBetter: boolean,
): boolean {
  const neededPx = LABEL_FROM_PX + widthPx;
  const [hasLeft, hasRight] = [fromLeftPx >= neededPx, chartPx - fromLeftPx >= neededPx];
  return hasLeft === hasRight ? isLeftBetter : hasLeft;
}

/** How far down the label moves, below zero for up. Zero while the boat does not touch it. */
export function makeWay(boat: Box, widthPx: number, isOnLeft: boolean): number {
  const alongPx = (isOnLeft ? -1 : 1) * boat.eastPx;
  const isNext = alongPx > LABEL_FROM_PX - BOAT_PX && alongPx < LABEL_FROM_PX + widthPx + BOAT_PX;
  const clearPx = BOAT_PX + HALF_LINE_PX;
  if (!isNext || Math.abs(boat.downPx) >= clearPx) return 0;
  return boat.downPx < 0 ? boat.downPx + clearPx : boat.downPx - clearPx;
}
