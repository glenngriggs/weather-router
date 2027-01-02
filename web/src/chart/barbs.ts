/** Wind barbs, drawn once for each speed. */

import type { Colors } from '../page/settings';

const STEP_KN = 5;
/** Half the side of the picture. The staff goes from its middle to the edge. */
const HALF_PX = 26;
const STAFF_PX = 22;
const BARB_PX = 9;
const BARB_RISE_PX = 4;
const BARB_GAP_PX = 4;
const CALM_RADIUS_PX = 3;
/** A slanted line of 1 pixel looks too pale. */
const LINE_PX = 1.4;
/** Keeps the lines readable on the colors of strong wind. */
const HALO_PX = 0.8;
/** The gray of the lines is as dark as the colors from this wind on. */
const STRONG_KN = 40;
const STRONG_HALO_PX = 1.3;

/** The name of a barb. On the southern half of the earth the barbs are on the other side. */
export function barbName(windKn: number, latDeg: number, colors: Colors): string {
  const knots = Math.round(windKn / STEP_KN) * STEP_KN;
  return `barb ${knots} ${latDeg < 0 ? 'south' : 'north'} ${colors}`;
}

/** What a barb is made of: 65 kn is a flag, a long line and a short one. */
export function barbParts(knots: number): { flags: number; long: number; short: number } {
  return {
    flags: Math.floor(knots / 50),
    long: Math.floor((knots % 50) / 10),
    short: Math.floor((knots % 10) / STEP_KN),
  };
}

/** For wind from the north. Null if this is not the name of a barb. */
export function drawBarb(
  name: string,
  { color, halo }: { color: string; halo: string },
  pixelRatio: number,
): ImageData | null {
  const [kind, knots, half] = name.split(' ');
  if (kind !== 'barb') return null;
  const side = 2 * HALF_PX * pixelRatio;
  const brush = new OffscreenCanvas(side, side).getContext('2d');
  if (!brush) return null;
  brush.scale(pixelRatio, pixelRatio);
  brush.translate(HALF_PX, HALF_PX);
  if (half === 'south') brush.scale(-1, 1);
  const { flags, long, short } = barbParts(Number(knots));
  const haloPx = Number(knots) < STRONG_KN ? HALO_PX : STRONG_HALO_PX;
  for (const [ink, widthPx] of [
    [halo, LINE_PX + 2 * haloPx],
    [color, LINE_PX],
  ] as const) {
    brush.strokeStyle = brush.fillStyle = ink;
    brush.lineWidth = widthPx;
    brush.beginPath();
    if (flags + long + short === 0) brush.arc(0, 0, CALM_RADIUS_PX, 0, 2 * Math.PI);
    else drawStaff(brush, flags, long, short);
    brush.stroke();
  }
  return brush.getImageData(0, 0, side, side);
}

function drawStaff(
  brush: OffscreenCanvasRenderingContext2D,
  flags: number,
  long: number,
  short: number,
): void {
  brush.moveTo(0, 0);
  brush.lineTo(0, -STAFF_PX);
  let y = -STAFF_PX;
  for (let i = 0; i < flags; i++) {
    brush.moveTo(0, y);
    brush.lineTo(BARB_PX, y);
    brush.lineTo(0, y + BARB_RISE_PX);
    brush.fill();
    y += BARB_RISE_PX + 1;
  }
  // A short line alone does not stand at the very end, or it would look like a long one.
  if (flags + long === 0) y += BARB_GAP_PX;
  for (let i = 0; i < long + short; i++) {
    const share = i < long ? 1 : 0.5;
    brush.moveTo(0, y);
    brush.lineTo(share * BARB_PX, y - share * BARB_RISE_PX);
    y += BARB_GAP_PX;
  }
}
