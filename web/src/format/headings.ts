/** Headings and wind directions as they stand on the screen. The engine works in true north. */

import type { Position } from '../position';
import { declinationDeg } from './magnetic';

export type North = 'true' | 'magnetic';

/** "083 T" or "083 M". North is 000 and never 360. */
export function formatHeading(
  trueDeg: number,
  north: North,
  place: Position,
  unixS: number,
): string {
  const isTrue = north === 'true';
  const shownDeg = isTrue ? trueDeg : trueDeg - declinationDeg(place, unixS);
  // Rounded first, because 359.6 becomes 360.
  const wholeDeg = ((Math.round(shownDeg) % 360) + 360) % 360;
  return `${String(wholeDeg).padStart(3, '0')} ${isTrue ? 'T' : 'M'}`;
}
