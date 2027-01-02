/** Sentences about an answer, made from its numbers. */

import type { Limit, UncheckedLimit } from '../engine/engine';
import { averagesOf } from '../engine/routeSketch';
import { UTC, formatDay, formatDayTimeZone, isoDay } from '../format/times';
import { formatSpeed, formatWaves, formatWindLimit, type HeightUnit } from '../format/units';
import { performanceOf, type Mode, type PassageLimit } from '../planning/boats';
import type { DaySailArea, ModelRun, OtherRoute, Route, RouteChoice } from '../planning/plan';
import { formatSpan } from '../planning/reasons';
import { distanceNm, type Position } from '../position';
import { errorOf, gradeOf, isLight, limitsFor, type Boat } from './boats';
import type { OwnLimits } from './settings';

const LIMIT_NAMES: Record<Limit, string> = {
  wind: 'wind',
  gust: 'gusts',
  waveHeight: 'waves',
  windOnTheBow: 'wind on the bow',
  wavesOnTheBow: 'waves on the bow',
  wavesFromBehind: 'waves from behind',
};

/** "HRRR run Sat 06:00 UTC, ECMWF run Sat 00:00 UTC" */
export function describeRuns(runs: ModelRun[]): string {
  return runs
    .map(({ model, timeUnixS }) => `${model} run ${formatDayTimeZone(timeUnixS, UTC)}`)
    .join(', ');
}

/** The table, the grade with the real error, and the share of the table that was used. */
export function describeBoatSpeeds(boat: Boat, mode: Mode): string {
  const { factor, isGuessed } = performanceOf(boat.check, mode);
  const weight = isLight(mode) ? 'racing weight' : 'loaded weight';
  const share = `${Math.round(factor * 100)} percent of it`;
  // A margin for a small crew is a guess too, even if the race results set the rest.
  const origin = isGuessed
    ? 'a guess'
    : mode === 'race'
      ? 'from its race results'
      : 'from its race results less a guess for a small crew';
  return `Boat speeds: ${boat.name} table for ${weight}, ${gradeOf(boat.check)}, ${errorOf(boat.check)}. We use ${share}, ${origin}.`;
}

/** If one model alone gives a time that is this much longer or shorter, the page says so. */
const DOUBT_SHARE = 0.1;
/** Below this, nobody would call one wind lighter than the other. */
const SAME_WIND_KN = 0.5;
const NOBODY_KNOWS = 'obody knows yet which is right.';

/** The most honest sign of doubt we have. Null if the models agree. */
export function describeDoubt(
  best: Route,
  others: OtherRoute[],
): { title: string; details: string } | null {
  const single = others.find(({ name }) => name.endsWith(' only'));
  if (!single) return null;
  if (!single.route) {
    return {
      title: `With the wind of ${single.name}, no route was found.`,
      details: `${single.problem} So no second forecast stands behind the best route.`,
    };
  }
  const [bestS, singleS] = [best, single.route].map(durationOf) as [number, number];
  if (Math.abs(singleS - bestS) <= DOUBT_SHARE * bestS) return null;
  return {
    title: 'The forecasts do not agree.',
    details: `The best route takes ${formatSpan(bestS)}, and with the wind of ${single.name} it takes ${formatSpan(singleS)}. N${NOBODY_KNOWS}`,
  };
}

/** The ensemble has other wind than the best route, so their times cannot be compared as they are. */
export function describeEnsembleWind(windKn: number, best: Route, others: OtherRoute[]): string[] {
  const bestKn = averagesOf(best.track).windKn;
  const isSame = Math.abs(windKn - bestKn) < SAME_WIND_KN;
  const strength = isSame
    ? 'about as strong here as'
    : `${windKn < bestKn ? 'lighter' : 'stronger'} here than`;
  const doubt = isSame ? '.' : `, and n${NOBODY_KNOWS}`;
  const ecmwf = others.find(({ name }) => name === 'ECMWF only')?.route;
  return [
    `These times, also the 8 in 10, come from ECMWF's own forecasts only. Their wind is ${strength} that of the best route, ${windKn.toFixed(1)} against ${bestKn.toFixed(1)} kn on average${doubt}`,
    ...(ecmwf
      ? [
          `One search with ECMWF only takes ${formatSpan(durationOf(ecmwf))}, the best route ${formatSpan(durationOf(best))}.`,
        ]
      : []),
  ];
}

function durationOf({ departureUnixS, finishUnixS }: Route): number {
  return finishUnixS - departureUnixS;
}

/** What a limit was not compared with. */
export function describeUncheckedLimit({ limit, timeUnixS }: UncheckedLimit, zone: string): string {
  const name = LIMIT_NAMES[limit];
  const missing = limit === 'gust' ? 'gusts' : limit.startsWith('wave') ? 'waves' : 'wind';
  return `Your limit for ${name} was not checked everywhere. From ${formatDayTimeZone(timeUnixS, zone)} the forecast has parts without ${missing}.`;
}

/** The limits in use and where each one comes from, for the line below the top row. */
export function describeLimits(boat: Boat, own: OwnLimits, unit: HeightUnit): string {
  const limits = limitsFor(boat, own, 'passage');
  const from = (name: PassageLimit) => {
    if (limits[name] === null) return 'none, the manual gives none';
    const value =
      name === 'waveHeightM' ? formatWaves(limits[name], unit) : formatWindLimit(limits[name]);
    if (own.limits[name] === undefined) return `${value} (from the owner's manual)`;
    const isMissing = boat.startingLimits[name].value === null;
    return `${value} (set by you${isMissing ? ', the manual gives none' : ''})`;
  };
  const { windOnTheBowKn, wavesOnTheBowM, wavesFromBehindM } = limits;
  const { motoring, avoidsNightArrival } = own;
  return [
    `wind ${from('windKn')}`,
    `gusts ${from('gustKn')}`,
    `waves ${from('waveHeightM')}`,
    windOnTheBowKn !== null && `wind on the bow ${formatWindLimit(windOnTheBowKn)} (set by you)`,
    wavesOnTheBowM !== null && `waves on the bow ${formatWaves(wavesOnTheBowM, unit)} (set by you)`,
    wavesFromBehindM !== null &&
      `waves from behind ${formatWaves(wavesFromBehindM, unit)} (set by you)`,
    avoidsNightArrival ? 'arrival in daylight only' : 'arrival at night allowed',
    motoring &&
      `engine at ${formatSpeed(motoring.speedKn)} where the boat sails under ${formatSpeed(motoring.belowKn)}`,
  ]
    .filter(Boolean)
    .join(', ');
}

/** The place furthest from the start that the boat can get to and be back in time. */
export function furthestCell({ cells }: Pick<DaySailArea, 'cells'>, start: Position) {
  const away = cells.map((cell) => ({ ...cell, milesNm: distanceNm(start, cell) }));
  return away.reduce<(typeof away)[number] | null>(
    (furthest, cell) => (cell.milesNm > (furthest?.milesNm ?? 0) ? cell : furthest),
    null,
  );
}

/** With the year, because an example can be on the site for long. */
export function describeExample(madeUnixS: number, zone: string): string {
  const year = isoDay(madeUnixS, zone).slice(0, 4);
  return `Example, from the forecast of ${formatDay(madeUnixS, zone)} ${year}.`;
}

/** What "none" means in the table of the ensemble. Empty if the word is not there. */
export function explainNone(
  choices: Pick<RouteChoice, 'averageS' | 'eightInTenS' | 'worstS'>[],
  mode: Mode,
): string {
  const hasNone = choices.some(({ averageS, eightInTenS, worstS }) =>
    [averageS, eightInTenS, worstS].includes(null),
  );
  if (!hasNone) return '';
  const late =
    'None: in too many of the forecasts the boat does not arrive safely before the wind ends';
  return `${late}${mode === 'race' ? '' : ', or breaks a limit'}.`;
}
