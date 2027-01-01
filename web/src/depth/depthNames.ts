/** How the page names the least depth that the sailor has chosen. */

import type { LeastDepth } from '../land/landFolder';

export const DEPTH_NAMES: Record<LeastDepth, string> = {
  off: 'off',
  '6ft': '6 ft',
  '12ft': '12 ft',
};

/** What the router keeps off. */
export function nameLand(leastDepth: LeastDepth): string {
  return leastDepth === 'off'
    ? 'land'
    : `land or water charted as shallower than ${DEPTH_NAMES[leastDepth]}`;
}

/** What helps if the charts leave no water that deep. The page never does this by itself. */
export function offerLessDepth(leastDepth: Exclude<LeastDepth, 'off'>): string {
  return `${leastDepth === '12ft' ? 'set the depth to 6 ft or off' : 'switch the depth off'} in the settings`;
}
