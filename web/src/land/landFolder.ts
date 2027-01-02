/** Where the site keeps its land and depths. Apart from the reader, which the backtest uses without a site. */

import { LandTiles } from './landTiles';

const MAP_FOLDER = `${import.meta.env.BASE_URL}map/`;
const LAND_FOLDER = `${MAP_FOLDER}land/`;
/** Water that GEBCO shows as shallower than 10 meters, in the format of the land. */
export const BANKS_FOLDER = `${MAP_FOLDER}banks/`;
/** Nothing in here may be asked for before the sailor has accepted NOAA's agreement. */
export const CHARTS_FOLDER = `${MAP_FOLDER}noaa-charts/`;

/** Water that NOAA's charts show as shallower than this counts as land. */
export type LeastDepth = 'off' | '3ft' | '6ft' | '12ft';

/** Reads the land, or the land together with the shallow water where there is any. */
export function landTiles(leastDepth: LeastDepth): LandTiles {
  return leastDepth === 'off'
    ? new LandTiles(LAND_FOLDER)
    : new LandTiles(`${CHARTS_FOLDER}shallow-${leastDepth}/`, LAND_FOLDER);
}
