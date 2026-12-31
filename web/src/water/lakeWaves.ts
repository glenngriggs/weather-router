/** Loads NOAA's waves for the Great Lakes (GLWU), which the scheduled job puts next to the site. */

import { fetchBytes } from '../fetchBytes';
import { loadSiteStatus, SITE_DATA_URL } from '../siteStatus';
import { waitForAll, type LoadedWind, type TimeSpan } from '../weather/bestWind';
import type { LatLonBox } from '../weather/cropping';
import { isWholeFile } from '../weather/windFile';
import { endNotice } from './openMeteoWater';

export const LAKE_WAVES = 'NOAA lake waves';
const SECONDS_PER_HOUR = 3600;
/** Every file ends this long after the start of its run. */
const LAST_HOUR = 120;
/** NOAA has a new run every 6 hours, and the job looks every 3. */
const OLD_RUN_HOURS = 12;
const AFTER_THE_END = 'After that they come from ECMWF, which is often too low on the lakes.';

/** Never fails. Without files the notices say why. */
export async function loadLakeWaves(area: LatLonBox, span: TimeSpan): Promise<LoadedWind> {
  const { done, failures } = await waitForAll([loadNear(area, span)]);
  return done[0] ?? { files: [], runs: [], notices: failures };
}

async function loadNear(area: LatLonBox, span: TimeSpan): Promise<LoadedWind> {
  const { newestUnixS, problem, areas } = (await loadSiteStatus()).lakeWaves;
  const lakes = areas.filter(({ box }) => overlap(box, area));
  const notices =
    problem === null ? [] : [`The last update of ${LAKE_WAVES} had a problem: ${problem}.`];
  const endUnixS = (newestUnixS ?? 0) + LAST_HOUR * SECONDS_PER_HOUR;
  if (newestUnixS === null || lakes.length === 0 || endUnixS <= span.fromUnixS) {
    return {
      files: [],
      runs: [],
      notices: [...notices, `There are no ${LAKE_WAVES} for this area at that time.`],
    };
  }
  const { done: files, failures } = await waitForAll(lakes.map(({ lake }) => loadLake(lake)));
  const ageHours = Math.round((Date.now() / 1000 - newestUnixS) / SECONDS_PER_HOUR);
  return {
    files,
    runs: files.length > 0 ? [{ model: LAKE_WAVES, timeUnixS: newestUnixS }] : [],
    notices: [
      ...notices,
      ...(ageHours > OLD_RUN_HOURS ? [`The ${LAKE_WAVES} are ${ageHours} hours old.`] : []),
      ...endNotice(LAKE_WAVES, endUnixS, span, AFTER_THE_END),
      ...failures,
    ],
  };
}

/** A damaged file would stop the engine, and with it the route. */
async function loadLake(lake: string): Promise<Uint8Array<ArrayBuffer>> {
  const what = `${LAKE_WAVES} for Lake ${lake.charAt(0).toUpperCase()}${lake.slice(1)}`;
  const file = await fetchBytes(`${SITE_DATA_URL}lake-waves/${lake}.wind`, what);
  if (await isWholeFile(file)) return file;
  throw new Error(`${what} could not be used. The file is damaged.`);
}

/** No lake is near the date line. */
function overlap(a: LatLonBox, b: LatLonBox): boolean {
  return (
    a.southDeg <= b.northDeg &&
    b.southDeg <= a.northDeg &&
    a.westDeg <= b.eastDeg &&
    b.westDeg <= a.eastDeg
  );
}
