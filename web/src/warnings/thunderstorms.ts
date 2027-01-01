/** The chance of thunderstorms along the route, from NOAA's National Blend of Models (NBM). */

import type { RoutePoint } from '../geometry';
import { openMeteoBucket, type FileVersion } from '../weather/bucket';
import { dayFolder, runTimeOfFolder } from '../weather/openMeteoReader';
import { readAtPlaces, type PointValues } from '../weather/pointReader';
import type { LambertGrid } from '../weather/windFile';
import { checked, stretchesWhere, type Checked, type Gap } from './checked';
import { takeSamples, type Sample, type Whereabouts } from './samples';

/** The chance of a thunderstorm at one place, in a span of 1, 3 or 6 hours. */
export interface ThunderstormChance extends RoutePoint {
  percent: number;
  fromUnixS: number;
  untilUnixS: number;
}

/**
 * Source: ecCodes on NOAA's blend.t12z.core.f060.co.grib2 of 2026-12-30. The crs_wkt in the
 * bucket has the same map and the same corners.
 */
const NBM_GRID: LambertGrid = {
  kind: 'lambert',
  earth_radius_m: 6371200,
  tangent_lat_deg: 25,
  central_lon_deg: -95,
  first_lat_deg: 19.229,
  first_lon_deg: -126.2766,
  step_m: 2539.703,
  model_rows: 1597,
  model_columns: 2345,
};
const NBM = { name: 'NBM', grid: NBM_GRID };
const FOLDER = 'data_run/ncep_nbm_conus/';
const VARIABLE = 'thunderstorm_probability';
/**
 * About an hour of sailing, and no place in an area is further than that from a sample. The model
 * is made for areas, not for single clouds. Each place costs a request.
 */
const STEPS = { routeNm: 10, areaNm: 7 };
/** Runs come every 3 hours and arrive after about 1.5. */
const OLD_RUN_HOURS = 12;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 24 * SECONDS_PER_HOUR;

const NOT_COVERED =
  'No thunderstorm forecast that a web page can read covers this part of the route. That does not mean there will be none.';
const TOO_LATE =
  'The thunderstorm forecast does not reach this part of the route, which is more than a week away.';

/** What was read for each route. We look every 10 minutes, but a run stays the newest for hours. */
const lastReads = new WeakMap<Whereabouts, { eTag: string; values: PointValues }>();

/** The highest chance at places where the boat goes, each in the time the boat can be there. */
export async function loadThunderstormChances(
  where: Whereabouts,
  nowUnixS: number,
): Promise<Checked<ThunderstormChance>> {
  const { version, runTimeUnixS } = await findNewestFile(nowUnixS);
  const samples = takeSamples(where, STEPS);
  const { timesUnixS, places } = await readOnce(where, version, samples);
  const lastUnixS = timesUnixS.at(-1) ?? -Infinity;

  const chances = samples.map(({ latDeg, lonDeg, timeUnixS, untilUnixS: leavesUnixS }, i) => {
    let highest: ThunderstormChance | null = null;
    for (const [hour, untilUnixS] of timesUnixS.entries()) {
      // A value belongs to the hours that end at its time.
      const fromUnixS = timesUnixS[hour - 1] ?? runTimeUnixS;
      const isThere = untilUnixS >= timeUnixS && (fromUnixS < leavesUnixS || hour === 0);
      const percent = places[i]?.[hour] ?? NaN;
      if (isThere && percent > (highest?.percent ?? -1)) {
        highest = { latDeg, lonDeg, timeUnixS, percent, fromUnixS, untilUnixS };
      }
    }
    return highest;
  });
  const missing = (reason: string, isPart: (sample: Sample, i: number) => boolean) =>
    stretchesWhere(samples, isPart).map((stretch): Gap => ({ reason, stretch }));
  const isTooLate = (sample: Sample) => sample.untilUnixS > lastUnixS;
  const gaps = [
    ...missing(TOO_LATE, isTooLate),
    ...missing(NOT_COVERED, (sample, i) => chances[i] === null && !isTooLate(sample)),
  ];
  if (nowUnixS - runTimeUnixS > OLD_RUN_HOURS * SECONDS_PER_HOUR) {
    gaps.push({ reason: 'The thunderstorm forecast is out of date.' });
  }
  return checked(
    chances.flatMap((chance) => chance ?? []),
    gaps,
  );
}

async function readOnce(
  where: Whereabouts,
  version: FileVersion,
  samples: Sample[],
): Promise<PointValues> {
  const last = lastReads.get(where);
  if (last?.eTag === version.eTag) return last.values;
  const values = await readAtPlaces(NBM, version, VARIABLE, '%', samples);
  lastReads.set(where, { eTag: version.eTag, values });
  return values;
}

async function findNewestFile(
  nowUnixS: number,
): Promise<{ version: FileVersion; runTimeUnixS: number }> {
  for (const day of [nowUnixS, nowUnixS - SECONDS_PER_DAY]) {
    const folders = await openMeteoBucket.listFolders(`${FOLDER}${dayFolder(day)}/`);
    for (const folder of folders.sort().reverse()) {
      const [version, meta] = await Promise.all([
        openMeteoBucket.findFile(`${folder}${VARIABLE}.om`),
        openMeteoBucket.findFile(`${folder}meta.json`),
      ]);
      // meta.json is written last. Without it, or with an older one, the upload is not done.
      if (version && meta && version.modifiedUnixMs <= meta.modifiedUnixMs) {
        return { version, runTimeUnixS: runTimeOfFolder(folder) };
      }
    }
  }
  throw new Error('There is no thunderstorm forecast from the last day.');
}
