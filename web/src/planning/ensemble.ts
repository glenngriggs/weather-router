/**
 * How sure the route is. The best route of each member says little, because every member knows its
 * own future. So those routes only show which real choices there are, and then each choice is
 * sailed through the wind of all members.
 */

import {
  callOnce,
  type EngineResult,
  type EngineRouteRequest,
  type EnsembleSize,
  type RouteSketch,
  type WeatherFiles,
  type Work,
} from '../engine/engine';
import { boxAround } from '../passageArea';
import { explainPick, measureFor, pickChoice, timesOf, type Sailed } from './choices';
import { findRoute } from './findRoute';
import { ask, only, type Job } from './job';
import type { EnsembleAnswer, EnsembleOffer, Question, RouteAnswer, RouteChoice } from './plan';
import { brokenLimitsOf, nameDangers, routeRequest } from './routes';
import { groupBySide } from './sides';

/**
 * Some members have less wind and take longer than the best route. The slowest of 51 took 1.9
 * times as long from Marblehead to Rockland on 2026-12-31. More hours are loaded if there is room.
 */
const LONGEST_SHARE = 2;
const PICKED = 'Best was picked because it does best over the whole ensemble.';
/** Room around the known route where the whole area is too large, as a share of its length. */
const NEAR_SHARE = 0.1;
/** How far a band reaches to each side at most, as a share of the best route. */
const WIDEST_BAND_SHARE = 0.1;

export interface LoadedMembers {
  /** The wind of each member, as the engine wants it. */
  winds: WeatherFiles[];
  runTimeUnixS: number;
  notices: string[];
}

export async function offerEnsemble(
  { weather, question, work }: Job,
  best: RouteAnswer,
): Promise<EnsembleOffer> {
  const { departureUnixS, finishUnixS, summary, track } = best;
  work.onProgress?.({ text: 'Looking up the size of the ensemble', share: null });
  const search = {
    area: weather.area,
    nearArea: boxAround(track, NEAR_SHARE * summary.sailedNm),
    span: {
      fromUnixS: departureUnixS,
      untilUnixS: departureUnixS + LONGEST_SHARE * (finishUnixS - departureUnixS),
    },
  };
  return { question, ...(await callOnce('offerEnsemble', search, work)) };
}

export async function loadMembers(size: EnsembleSize, work: Work): Promise<LoadedMembers> {
  const { area, span } = size;
  const { members, runTimeUnixS, notices } = await callOnce('loadEnsemble', { area, span }, work);
  return {
    winds: members.map((file) => [file]),
    runTimeUnixS,
    notices: [...new Set([...size.notices, ...notices])],
  };
}

export async function routeEnsemble(job: Job, members: LoadedMembers): Promise<EnsembleAnswer> {
  const { question } = job;
  const { winds, runTimeUnixS } = members;
  const sail = sailInAll(job, winds);
  const own = (await sail([{}])).map(only);
  const found = own.flatMap((result) => (result.problem === null ? [result.answer] : []));
  if (found.length === 0) {
    const reason = own[0]?.problem ?? '';
    throw new Error(`The boat has no route in any member of the ensemble. ${reason}`);
  }

  const lines = found.map(({ line }) => line);
  const sides = groupBySide(lines);
  const widestNm = WIDEST_BAND_SHARE * Math.min(...found.map(({ summary }) => summary.sailedNm));
  const bands = sides.map(({ typical, toNextNm }) => ({
    track: lines[typical] ?? [],
    distanceNm: Math.min(widestNm, toNextNm),
  }));
  const results = await sail(bands.map((band) => ({ band })));
  const bySide = sides.map((_, side) => results.map((member) => member[side]));
  const times = timesOf(
    bySide.map((members) => members.map((result) => toSailed(result, question))),
  );
  const choices = times.map((time, i): RouteChoice => {
    const { name = '', routes = [] } = sides[i] ?? {};
    return { name, track: bands[i]?.track ?? [], ownRoutes: routes.length, ...time };
  });

  const measure = measureFor(question.mode);
  const picked = pickChoice(choices, measure);
  const band = picked && bands[choices.indexOf(picked)];
  const failed = own.length - found.length;
  return {
    runTimeUnixS,
    memberCount: winds.length,
    windKn: averageWind(found),
    choices,
    picked,
    route: band ? { ...(await findRoute(job, { band })), origin: PICKED } : null,
    reasons: explainPick(choices, measure, winds.length),
    notices: [
      ...members.notices,
      ...(failed > 0
        ? [`In ${failed} of ${winds.length} members the boat does not arrive before the wind ends.`]
        : []),
      ...sides.flatMap(({ name }, side) =>
        describeFaults(bySide[side] ?? [], sides.length > 1 ? ` by the ${name}` : ''),
      ),
    ],
  };
}

/** Sends quick searches through the wind of every member, and counts on over all rounds. */
function sailInAll(job: Job, winds: WeatherFiles[]) {
  const { question, work } = job;
  /** One round for the members' own routes and one for the choices. */
  const total = 2 * winds.length;
  let done = 0;
  return (requests: Partial<EngineRouteRequest>[]) =>
    Promise.all(
      winds.map(async (wind) => {
        const quick = requests.map((more) => routeRequest(question, { ...more, isQuick: true }));
        const results = await ask(job, 'sketchRoutes', quick, wind);
        done++;
        const text = `Sailing in the wind of all ${winds.length} members`;
        work.onProgress?.({ text, share: done / total });
        return results;
      }),
    );
}

type Result = EngineResult<RouteSketch> | undefined;

function averageWind(sketches: RouteSketch[]): number {
  return sketches.reduce((sum, { averages }) => sum + averages.windKn, 0) / sketches.length;
}

/** Why members have no time for a way, or why it may be worse there than the table says. */
function describeFaults(members: Result[], way: string): string[] {
  const found = members.flatMap((result) => (result?.problem === null ? [result.answer] : []));
  const dangers = found.map(nameDangers).filter((names) => names.length > 0);
  const unchecked = found.filter(({ uncheckedLimits }) => uncheckedLimits.length > 0).length;
  const inMembers = (count: number) => `In ${count} of ${members.length} members`;
  return [
    ...(dangers.length > 0
      ? [
          `${inMembers(dangers.length)} the route${way} is not safe: ${[...new Set(dangers.flat())].join(', ')}. They count as outside the limits and have no time.`,
        ]
      : []),
    ...(unchecked > 0
      ? [`${inMembers(unchecked)} not every limit could be checked on the route${way}.`]
      : []),
  ];
}

/** The time of a route that nobody should sail is a guess, so it does not count. */
function toSailed(result: Result, question: Question): Sailed {
  if (result?.problem !== null || nameDangers(result.answer).length > 0) return null;
  return {
    durationS: result.answer.finishUnixS - question.departureUnixS,
    keepsLimits: brokenLimitsOf(result.answer, question).length === 0,
  };
}
