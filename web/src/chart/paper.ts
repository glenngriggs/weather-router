/** A little less than A4 and Letter have between their margins. */
const PAPER_WIDTH_PX = 680;

/** What has to keep its size on the screen is printed like that, or smaller as a whole if it is too wide. */
export function zoomToPaper(widthPx: number): number {
  return Math.min(1, PAPER_WIDTH_PX / widthPx);
}
