/** Loads a coarser grid of the same forecast for the chart around the route. Only for the eye. */

import { makeWindGrid } from '../chart/makeWindGrid';
import type { WindGrid } from '../chart/windGrid';
import {
  chooseRun,
  lastTimeUnixS,
  type LoadedWind,
  type TimeSpan,
  type WindSource,
} from './bestWind';
import { canCropGrid, type LatLonBox } from './cropping';
import { ECMWF_OCEAN, GFS, HRRR, RRFS_13_KM, type OpenMeteoModel } from './openMeteoModels';
import { countValues, readModelFile } from './openMeteoReader';

/** Kept on whole steps, so that the points of ECMWF are also points of the chart. */
const STEP_DEG = 0.25;
/** As often as ECMWF has it on this grid. */
const EVERY_HOURS = 3;
/** Loaded past each side of the chart, as a share of it. */
const BESIDE_SHARE = 0.3;
const LAST_LAT_DEG = 85;
/** More would be a download of over 2 MB. */
const MOST_VALUES = 3_000_000;
const SECONDS_PER_HOUR = 3600;

const WIDE_MODELS: Record<WindSource, OpenMeteoModel> = {
  best: ECMWF_OCEAN,
  ECMWF: ECMWF_OCEAN,
  RRFS: RRFS_13_KM,
  GFS,
  HRRR,
};

export interface WideWindRequest {
  source: WindSource;
  box: LatLonBox;
  span: TimeSpan;
  /** What the route was made with. */
  runs: LoadedWind['runs'];
  nowUnixS: number;
}

/** Null if there is none, or if it is too much to load for the eye alone. */
export async function loadWideWind({
  source,
  box,
  span,
  runs,
  nowUnixS,
}: WideWindRequest): Promise<WindGrid | null> {
  const model = withoutGusts(WIDE_MODELS[source]);
  // A run that came after the route was made would show another wind than the boat has.
  const used = runs.find((run) => run.model === model.name)?.timeUnixS;
  if (!canCropGrid(model, box)) return null;
  const { run } = await chooseRun(model, span, used ?? nowUnixS);
  if (!run) return null;
  const hourOf = (unixS: number) => (unixS - run.timeUnixS) / SECONDS_PER_HOUR;
  const lastUnixS = Math.min(span.untilUnixS, lastTimeUnixS(run));
  const hours = { firstHour: hourOf(span.fromUnixS), lastHour: hourOf(lastUnixS) };
  if (countValues(run, box, hours) > MOST_VALUES) return null;
  const file = await readModelFile(run, box, hours);
  return file && makeWindGrid([file], box, span, { stepDeg: STEP_DEG, everyHours: EVERY_HOURS });
}

/** The chart has no gusts on it, and they are a third of the download. */
function withoutGusts(model: OpenMeteoModel): OpenMeteoModel {
  const rest = { ...model };
  delete rest.gust;
  return rest;
}

/** With a part more on every side, so that moving the chart a little needs no new one. */
export function wideBox({ southDeg, westDeg, northDeg, eastDeg }: LatLonBox): LatLonBox {
  const widthDeg = (((eastDeg - westDeg) % 360) + 360) % 360;
  const [upDeg, rightDeg] = [(northDeg - southDeg) * BESIDE_SHARE, widthDeg * BESIDE_SHARE];
  const down = (deg: number) => Math.floor(deg / STEP_DEG) * STEP_DEG;
  const up = (deg: number) => Math.ceil(deg / STEP_DEG) * STEP_DEG;
  return {
    southDeg: Math.max(-LAST_LAT_DEG, down(southDeg - upDeg)),
    westDeg: down(westDeg - rightDeg),
    northDeg: Math.min(LAST_LAT_DEG, up(northDeg + upDeg)),
    eastDeg: up(westDeg + widthDeg + rightDeg),
  };
}
