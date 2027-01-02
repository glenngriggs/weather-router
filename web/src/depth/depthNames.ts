/** How the page names the least depth that the sailor has chosen. */

import type { LeastDepth } from '../land/landFolder';

export const DEPTH_NAMES: Record<LeastDepth, string> = {
  off: 'off',
  '3ft': '3 ft',
  '6ft': '6 ft',
  '12ft': '12 ft',
};

/** The charts cut depths off after a tenth of a meter, so their 6 foot line is at 1.8 meters. */
export const CHARTED_M: Record<Exclude<LeastDepth, 'off'>, number> = {
  '3ft': 0.9,
  '6ft': 1.8,
  '12ft': 3.6,
};

/** What is open at one of these is open at each one before it. */
export const CHARTED_DEPTHS = ['3ft', '6ft', '12ft'] as const;

const LESS_DEPTH: Record<Exclude<LeastDepth, 'off'>, string> = {
  '3ft': 'switch the depth off',
  '6ft': 'set the depth to 3 ft or off',
  '12ft': 'set the depth to 6 ft, 3 ft or off',
};

/** What the router keeps off. */
export function nameLand(leastDepth: LeastDepth): string {
  return leastDepth === 'off'
    ? 'land'
    : `land or water charted as shallower than ${DEPTH_NAMES[leastDepth]}`;
}

/** What helps if the charts leave no water that deep. The page never does this by itself. */
export function offerLessDepth(leastDepth: Exclude<LeastDepth, 'off'>): string {
  return `${LESS_DEPTH[leastDepth]} in the settings`;
}
