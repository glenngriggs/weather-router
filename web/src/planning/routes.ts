/** Turns questions into requests for the engine, and its answers into routes for the page. */

import type {
  EngineRouteRequest,
  Limit,
  RouteSketch,
  TimedRouteAnswer,
  Trip,
  WithoutSails,
} from '../engine/engine';
import { nameLand } from '../depth/depthNames';
import type { LeastDepth } from '../land/landFolder';
import { formatPosition } from '../places/coordinates';
import { joinNames } from '../format/names';
import { formatDayTimeZone } from '../format/times';
import { formatWaves, formatWind, formatWindLimit, type HeightUnit } from '../format/units';
import { missingLimits, type Mode, type PassageLimit } from './boats';
import type { AnyBrokenLimit, Dangers, NightArrival, Question, Route } from './plan';
import { isNight, nextSunrise } from './sun';

/** The search and the simulator check each other. A larger difference is a bug. */
const MOST_DIFFERENCE = 0.01;

const PASSAGE_LIMIT_NAMES: Record<PassageLimit, string> = {
  windKn: 'wind',
  gustKn: 'gusts',
  waveHeightM: 'waves',
};

const MODE_NAMES: Record<Mode, string> = {
  race: 'Race',
  passage: 'Passage',
  departure: 'Departure',
  daySail: 'Day sail',
};

/** Throws a sentence that says what is wrong with the question. */
export function checkQuestion({ mode, limits, performanceFactor }: Question): void {
  // JSON turns a number that is not finite into null, and null means no limit.
  if (Object.values(limits).some((value) => value !== null && !isAboveZero(value))) {
    throw new Error('A limit has to be a number above zero.');
  }
  if (!isAboveZero(performanceFactor)) {
    throw new Error('The performance factor has to be a number above zero.');
  }
  const missing = missingLimits(limits, mode).map((name) => PASSAGE_LIMIT_NAMES[name]);
  if (missing.length > 0) {
    throw new Error(
      `${MODE_NAMES[mode]} needs a limit for ${joinNames(missing)}. We found none for this boat, so set your own.`,
    );
  }
}

function isAboveZero(value: unknown): boolean {
  return typeof value === 'number' && value > 0 && value < Infinity;
}

export function tripOf({
  course,
  departureUnixS,
  limits,
  performanceFactor,
  motoring,
}: Question): Trip {
  const { start, finish } = course;
  return { start, finish, departureUnixS, limits, performanceFactor, motoring };
}

export function routeRequest(
  question: Question,
  more: Partial<EngineRouteRequest> = {},
): EngineRouteRequest {
  return { ...tripOf(question), marks: question.course.marks, ...more };
}

export function toRoute(
  { track, markPoints, summary, uncheckedLimits, ...answer }: TimedRouteAnswer,
  question: Question,
): Route {
  const { departureUnixS } = question;
  return {
    departureUnixS,
    finishUnixS: answer.finishUnixS,
    searchedFinishUnixS: answer.searchedFinishUnixS,
    track,
    brokenLimits: brokenLimitsOf(answer, question),
    ...dangersOf(answer),
    uncheckedLimits,
    markPoints,
    summary,
    notices: noticesOf(answer, departureUnixS),
  };
}

/** Those of the engine, and the arrival at night, which the engine knows nothing about. */
export function brokenLimitsOf(
  { brokenLimits, finishUnixS }: Pick<RouteSketch, 'brokenLimits' | 'finishUnixS'>,
  { avoidsNightArrival, course: { finish } }: Pick<Question, 'avoidsNightArrival' | 'course'>,
): AnyBrokenLimit[] {
  if (!avoidsNightArrival || !isNight(finish, finishUnixS)) return brokenLimits;
  const night: NightArrival = {
    limit: 'nightArrival',
    latDeg: finish.latDeg,
    lonDeg: finish.lonDeg,
    timeUnixS: finishUnixS,
    sunriseUnixS: nextSunrise(finish, finishUnixS),
  };
  return [...brokenLimits, night];
}

/** Says so if the search and the simulator do not agree. */
export function noticesOf(
  { finishUnixS, searchedFinishUnixS }: Pick<RouteSketch, 'finishUnixS' | 'searchedFinishUnixS'>,
  departureUnixS: number,
): string[] {
  const difference = Math.abs(
    (searchedFinishUnixS - departureUnixS) / (finishUnixS - departureUnixS) - 1,
  );
  if (difference <= MOST_DIFFERENCE) return [];
  const percent = (difference * 100).toFixed(1);
  return [
    `The check of this route differs by ${percent} percent. Do not rely on the arrival time.`,
  ];
}

export function dangersOf({ touches, wrongSideMarks, withoutSails }: Dangers): Dangers {
  return { touches, wrongSideMarks, withoutSails };
}

/** Why nobody should sail this route, in whole sentences. */
export function describeDangers(
  { touches: [touched], wrongSideMarks, withoutSails }: Dangers,
  zone: string,
  leastDepth: LeastDepth = 'off',
): string[] {
  return [
    ...(touched
      ? [
          `The route touches ${nameLand(leastDepth)} or a closed area near ${formatPosition(touched)}. Do not sail it.`,
        ]
      : []),
    ...(withoutSails ? [describeNoSails(withoutSails, zone)] : []),
    ...wrongSideMarks.map(
      (mark) => `The route passes mark ${mark + 1} on the wrong side. Do not sail it.`,
    ),
  ];
}

function describeNoSails(worst: WithoutSails, zone: string): string {
  const { windKn, timeUnixS, firstTimeUnixS } = worst;
  const where = `${formatWind(windKn)} near ${formatPosition(worst)}, ${formatDayTimeZone(timeUnixS, zone)}`;
  const first =
    firstTimeUnixS < timeUnixS
      ? ` It is first too strong ${formatDayTimeZone(firstTimeUnixS, zone)}.`
      : '';
  return `The wind is too strong for any sails: ${where}.${first} We know of none that this boat can safely carry on that heading, and there is no other way. The times after that are a guess. Do not sail it.`;
}

/** The same in a few words, for a table. */
export function nameDangers({ touches, wrongSideMarks, withoutSails }: Dangers): string[] {
  return [
    ...(touches.length > 0 ? ['touches land'] : []),
    ...(withoutSails ? ['no sails for the wind'] : []),
    ...(wrongSideMarks.length > 0 ? ['wrong side of a mark'] : []),
  ];
}

type LimitResults = Pick<Route, 'brokenLimits' | 'uncheckedLimits'>;

/** How a route does against the limits, for a table. Only "kept" means that all were checked. */
export function nameLimits({ brokenLimits, uncheckedLimits }: LimitResults): string {
  const unchecked = joinNames(uncheckedLimits.map(({ limit }) => LIMIT_WORDS[limit].name));
  const words = [
    ...(brokenLimits.length > 0 ? ['broken'] : []),
    ...(unchecked === '' ? [] : [`not checked: ${unchecked}`]),
  ];
  return words.length > 0 ? words.join(', ') : 'kept';
}

/** All that speaks against taking another route instead, however fast it is. */
export function faultsAgainst(best: Route, other: Route): string[] {
  const { uncheckedLimits } = other;
  return [
    ...(other.brokenLimits.length > 0 ? ['breaks a limit'] : []),
    ...nameDangers(other),
    ...(uncheckedLimits.length > best.uncheckedLimits.length
      ? [nameLimits({ brokenLimits: [], uncheckedLimits })]
      : []),
  ];
}

/** All that speaks against a route, each in a few words. */
export function faultsOf(answer: RouteSketch, question: Question): string[] {
  const brokenLimits = brokenLimitsOf(answer, question);
  const unchecked = nameLimits({ ...answer, brokenLimits: [] });
  return [
    ...(brokenLimits.length > 0 ? ['breaks a limit'] : []),
    ...(unchecked === 'kept' ? [] : [unchecked]),
    ...nameDangers(answer),
  ];
}

const LIMIT_WORDS: Record<Limit, { name: string; isWind: boolean }> = {
  wind: { name: 'wind', isWind: true },
  gust: { name: 'gusts', isWind: true },
  waveHeight: { name: 'waves', isWind: false },
  windOnTheBow: { name: 'wind on the bow', isWind: true },
  wavesOnTheBow: { name: 'waves on the bow', isWind: false },
  wavesFromBehind: { name: 'waves from behind', isWind: false },
};

/** Which limit a route breaks, where and when. */
export function describeBrokenLimit(
  broken: AnyBrokenLimit,
  zone: string,
  heightUnit: HeightUnit,
): string {
  const time = formatDayTimeZone(broken.timeUnixS, zone);
  if (broken.limit === 'nightArrival') {
    const { sunriseUnixS } = broken;
    const wait =
      sunriseUnixS === null
        ? 'The sun does not rise there on the next day.'
        : `The sun rises at ${formatDayTimeZone(sunriseUnixS, zone)}.`;
    return `It arrives at night, ${time}. ${wait}`;
  }
  const { name, isWind } = LIMIT_WORDS[broken.limit];
  const format = (value: number) =>
    isWind ? formatWindLimit(value) : formatWaves(value, heightUnit);
  const [value, allowed] = [format(broken.value), format(broken.allowed)];
  const first =
    broken.firstTimeUnixS < broken.timeUnixS
      ? `, and it first goes past that ${formatDayTimeZone(broken.firstTimeUnixS, zone)}`
      : '';
  return `It meets ${name} of ${value === allowed ? 'just over ' : ''}${value} near ${formatPosition(broken)}, ${time}. Your limit is ${allowed}${first}.`;
}
