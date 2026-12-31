/**
 * Which model is right today: the forecasts of yesterday next to the wind that was measured
 * near the passage. This never changes a forecast. A day or two is too short to learn from.
 */

import { distanceToWayNm } from '../geometry';
import { areaAround } from '../passageArea';
import { distanceNm, normalizeLonDeg, toRadians, type Position } from '../position';
import { isOnGreatLakes } from '../water/coastalModels';
import { rrfsFor, waitForAll } from '../weather/bestWind';
import { ECMWF, HRRR, type OpenMeteoModel } from '../weather/openMeteoModels';
import { findRunAt, type ForecastRun } from '../weather/openMeteoReader';
import { readAtPlaces } from '../weather/pointReader';
import { loadObservations, type Station } from './observations';

export interface ModelChecks {
  /** Empty if nothing could be compared. The notices say why. */
  checks: ModelCheck[];
  notices: string[];
}

export interface ModelCheck {
  model: string;
  runTimeUnixS: number;
  /** The hours that were compared, as hours after the start of the run. */
  hoursAhead: { first: number; last: number };
  /** Mean of forecast minus measured. Below zero the model was too light. */
  speedErrorKn: number;
  /** Mean size of the error, to either side. Null if the wind was too light to tell. */
  directionErrorDeg: number | null;
  stations: number;
}

/** Wind of a model at one place, for each hour compared. */
interface ForecastWind {
  speedsKn: number[];
  fromDeg: number[];
}

/** Buoys feed the start of a run, so a model looks better in its first hours than it is. */
const FEWEST_HOURS_AHEAD = 12;
const HOURS_COMPARED = 24;
/** HRRR reaches 48 hours only in these runs, and RRFS has no others. */
const HOURS_BETWEEN_RUNS = 6;
/** If one run is missing, the one before it still reaches the newest reading. */
const RUNS_TO_TRY = 2;

const NEAR_WAY_NM = 50;
/** A harbor full of stations should not count more than the open water. */
const SMALLEST_SPACING_NM = 10;
const MOST_STATIONS = 12;
const FEWEST_STATIONS = 3;
/** Of the hours compared. A station that was silent for longer is left out. */
const FEWEST_READINGS = 12;
/**
 * Our own choice, about 3 m/s. In less wind the direction wanders, and it would say little
 * about a model.
 */
const STEADY_WIND_KN = 6;
/** The job runs every 3 hours, and readings take about 1 hour to come in. */
const OLD_READING_HOURS = 6;

const SECONDS_PER_HOUR = 3600;
const KN_PER_M_PER_S = SECONDS_PER_HOUR / 1852;
const FULL_CIRCLE_DEG = 360;

const NO_STATIONS =
  'No station near this passage measured the wind in the last day, so the models cannot be compared.';
const FEW_STATIONS =
  'There are fewer than 3 stations near this passage. That is too few to say which model is right.';
const NO_BUOYS =
  'Only shore stations measured the wind near this passage. Many are sheltered, so the models can look too strong.';
const NO_LAKE_BUOYS =
  'No buoy near this passage measures wind now. On the Great Lakes they are taken out for the winter. Only shore stations are used, and they say less about the open lake.';

/** Never fails. If nothing can be compared, the notices say why. */
export async function checkModels(way: Position[], nowUnixS: number): Promise<ModelChecks> {
  const loading = await waitForAll([loadObservations()]);
  const observations = loading.done[0];
  if (!observations) return { checks: [], notices: loading.failures };

  const { hoursUnixS } = observations;
  const near = nearestFirst(observations.stations, way);
  const newest = hoursUnixS.findLastIndex((_, hour) => near.some((s) => s.speedsKn[hour] != null));
  const newestUnixS = hoursUnixS[newest];
  if (newestUnixS === undefined) return { checks: [], notices: [NO_STATIONS] };
  const hours = hoursUnixS
    .map((_, hour) => hour)
    .slice(0, newest + 1)
    .slice(-HOURS_COMPARED);
  const stations = spreadOut(
    near.filter(
      ({ speedsKn }) => hours.filter((hour) => speedsKn[hour] != null).length >= FEWEST_READINGS,
    ),
  );
  if (stations.length === 0) return { checks: [], notices: [NO_STATIONS] };

  const area = areaAround(way);
  const { done, failures } = await waitForAll(
    [HRRR, rrfsFor(area), ECMWF].map((model) => checkModel(model, stations, hoursUnixS, hours)),
  );
  return {
    checks: done.flatMap((check) => check ?? []),
    notices: [
      ...failures,
      ...(stations.length < FEWEST_STATIONS ? [FEW_STATIONS] : []),
      ...oldReadingNotice((nowUnixS - newestUnixS) / SECONDS_PER_HOUR),
      ...(stations.some(isBuoy) ? [] : [isOnGreatLakes(area) ? NO_LAKE_BUOYS : NO_BUOYS]),
    ],
  };
}

/** Such as "HRRR: 1.2 kn too light, 14° off, 6 stations". */
export function describeCheck(check: ModelCheck): string {
  const { model, speedErrorKn, directionErrorDeg, stations } = check;
  const size = Math.abs(speedErrorKn).toFixed(1);
  const speed =
    size === '0.0'
      ? 'right speed on average'
      : `${size} kn too ${speedErrorKn < 0 ? 'light' : 'strong'}`;
  const direction =
    directionErrorDeg === null
      ? 'too little wind to compare directions'
      : `${Math.round(directionErrorDeg)}° off`;
  return `${model}: ${speed}, ${direction}, ${stations} ${stations === 1 ? 'station' : 'stations'}`;
}

function nearestFirst(stations: Station[], way: Position[]): Station[] {
  return stations
    .map((station) => ({ station, awayNm: distanceToWayNm(station, way) }))
    .filter(({ awayNm }) => awayNm <= NEAR_WAY_NM)
    .sort((a, b) => a.awayNm - b.awayNm)
    .map(({ station }) => station);
}

function spreadOut(stations: Station[]): Station[] {
  const chosen: Station[] = [];
  for (const station of stations) {
    if (chosen.length === MOST_STATIONS) break;
    if (chosen.every((other) => distanceNm(station, other) >= SMALLEST_SPACING_NM)) {
      chosen.push(station);
    }
  }
  return chosen;
}

/** NDBC gives buoys a number, and stations on land a name with letters. */
function isBuoy({ id }: Station): boolean {
  return /^\d+$/.test(id);
}

function oldReadingNotice(ageHours: number): string[] {
  if (ageHours <= OLD_READING_HOURS) return [];
  return [
    `The newest measured wind is ${Math.round(ageHours)} hours old. This shows how the models did before that.`,
  ];
}

/** Null if the model has none of the stations. */
async function checkModel(
  model: OpenMeteoModel,
  stations: Station[],
  hoursUnixS: number[],
  hours: number[],
): Promise<ModelCheck | null> {
  const times = hours.map((hour) => hoursUnixS[hour] ?? NaN);
  const [firstUnixS = NaN, lastUnixS = NaN] = [times[0], times.at(-1)];
  const run = await findOlderRun(model, firstUnixS);
  const forecasts = await readForecasts(run, stations, times);
  const compared = stations.flatMap((station, i) => {
    const forecast = forecasts[i];
    return forecast ? [compare(station, forecast, hours)] : [];
  });
  if (compared.length === 0) return null;
  // Every reading counts the same. A station with one hour of steady wind must not weigh as
  // much as one with a whole day.
  const speedErrors = compared.flatMap((station) => station.speedErrorsKn);
  const directionErrors = compared.flatMap((station) => station.directionErrorsDeg);
  const hoursAhead = (timeUnixS: number) => (timeUnixS - run.timeUnixS) / SECONDS_PER_HOUR;
  return {
    model: model.name,
    runTimeUnixS: run.timeUnixS,
    hoursAhead: { first: hoursAhead(firstUnixS), last: hoursAhead(lastUnixS) },
    speedErrorKn: mean(speedErrors),
    directionErrorDeg: directionErrors.length > 0 ? mean(directionErrors) : null,
    stations: compared.length,
  };
}

/** The newest long run that was at least 12 hours old at the first hour compared. */
async function findOlderRun(model: OpenMeteoModel, firstUnixS: number): Promise<ForecastRun> {
  // Gusts are not compared, and without them there is one file less to look up.
  const windOnly = { ...model };
  delete windOnly.gust;
  const stepS = HOURS_BETWEEN_RUNS * SECONDS_PER_HOUR;
  const newestStartUnixS =
    Math.floor((firstUnixS - FEWEST_HOURS_AHEAD * SECONDS_PER_HOUR) / stepS) * stepS;
  for (let back = 0; back < RUNS_TO_TRY; back++) {
    const run = await findRunAt(windOnly, newestStartUnixS - back * stepS);
    if (run) return run;
  }
  throw new Error(`There is no ${model.name} run from yesterday to compare with measured wind.`);
}

/**
 * The model's wind at the grid point nearest to each station, in m/s and then knots. Readings
 * and forecasts are both on the full hour, so nothing has to be averaged between two values.
 */
async function readForecasts(
  run: ForecastRun,
  stations: Station[],
  timesUnixS: number[],
): Promise<(ForecastWind | null)[]> {
  const { variables } = run.model;
  const isTurned = variables.kind === 'wind_speed_direction';
  const read = (name: string, unit: 'm/s' | '°') => {
    const file = run.files.get(name);
    if (!file) throw new Error(`The ${run.model.name} run has no ${name}.`);
    return readAtPlaces(run.model, file, name, unit, stations);
  };
  const [first, second] = await Promise.all([
    read(variables.names[0], 'm/s'),
    read(variables.names[1], isTurned ? '°' : 'm/s'),
  ]);
  const steps = timesUnixS.map((time) => first.timesUnixS.indexOf(time));
  if (steps.includes(-1)) throw new Error(`The ${run.model.name} run has hours missing.`);

  return stations.map((station, i) => {
    const [a, b] = [first.places[i], second.places[i]];
    if (!a || !b) return null;
    const winds = steps.map((step) => {
      const [x = NaN, y = NaN] = [a[step], b[step]];
      if (isTurned) return { speed: x, fromDeg: y };
      const alongGridDeg = (Math.atan2(-x, -y) * 180) / Math.PI;
      return { speed: Math.hypot(x, y), fromDeg: alongGridDeg + gridTurnDeg(run.model, station) };
    });
    // The 13 km RRFS has corners without data.
    if (winds.some(({ speed }) => Number.isNaN(speed))) return null;
    return {
      speedsKn: winds.map(({ speed }) => speed * KN_PER_M_PER_S),
      fromDeg: winds.map(({ fromDeg }) => fromDeg),
    };
  });
}

/** How far the grid's north is turned clockwise from true north at this place. */
function gridTurnDeg({ grid, windAxes }: OpenMeteoModel, { lonDeg }: Position): number {
  if (windAxes === 'true_north' || grid.kind !== 'lambert') return 0;
  return Math.sin(toRadians(grid.tangent_lat_deg)) * normalizeLonDeg(lonDeg - grid.central_lon_deg);
}

function compare(station: Station, forecast: ForecastWind, hours: number[]) {
  const speedErrorsKn: number[] = [];
  const directionErrorsDeg: number[] = [];
  hours.forEach((hour, i) => {
    const [speedKn, fromDeg] = [station.speedsKn[hour] ?? null, station.fromDeg[hour] ?? null];
    if (speedKn === null) return;
    speedErrorsKn.push((forecast.speedsKn[i] ?? NaN) - speedKn);
    if (fromDeg === null || speedKn < STEADY_WIND_KN) return;
    directionErrorsDeg.push(angleBetweenDeg(forecast.fromDeg[i] ?? NaN, fromDeg));
  });
  return { speedErrorsKn, directionErrorsDeg };
}

/** The smaller way around, so that 350 and 10 degrees are 20 apart. */
export function angleBetweenDeg(aDeg: number, bDeg: number): number {
  const apartDeg = Math.abs(aDeg - bDeg) % FULL_CIRCLE_DEG;
  return Math.min(apartDeg, FULL_CIRCLE_DEG - apartDeg);
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
