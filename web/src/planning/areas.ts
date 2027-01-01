/** Where the boat can be and still finish in time. */

import type { AreaAnswer, AreaRequest } from '../engine/engine';
import type { Position } from '../position';
import { GFS } from '../weather/openMeteoModels';
import { ask, only, type Job } from './job';
import type { Question, RouteAnswer } from './plan';
import { tripOf } from './routes';
import { isNight } from './sun';

const SECONDS_PER_HOUR = 3600;
/** The spare area holds every way that takes at most this much longer than the best one. */
const SPARE_SHARE = 0.02;
/** A current can carry the boat further than its own speed does. */
const CURRENT_KN = 3;

/**
 * One area for each leg of the course. A leg starts when the best route passes its mark, and all
 * the spare time of the course may be used on it.
 */
export function findSpareArea(job: Job, best: RouteAnswer): Promise<AreaAnswer[]> {
  const { track, markPoints, departureUnixS, finishUnixS } = best;
  const spareS = SPARE_SHARE * (finishUnixS - departureUnixS);
  const { start, finish } = job.question.course;
  const passed = markPoints.flatMap((index) => track[index] ?? []);
  const legStarts = [{ ...start, timeUnixS: departureUnixS }, ...passed];
  const legEnds = [...passed, { ...finish, timeUnixS: finishUnixS }];
  return Promise.all(
    legStarts.map((from, leg) => {
      const to = legEnds[leg] ?? from;
      return findArea(job, {
        ...tripOf(job.question),
        start: from,
        finish: to,
        departureUnixS: from.timeUnixS,
        latestFinishUnixS: to.timeUnixS + spareS,
      });
    }),
  );
}

export function findDaySailArea(job: Job, backByUnixS: number): Promise<AreaAnswer> {
  const trip = tripOf(job.question);
  return findArea(job, { ...trip, finish: trip.start, latestFinishUnixS: backByUnixS });
}

/** An area has no arrival that could break this limit, so it has to be said. */
export function describeDarkReturn(
  { avoidsNightArrival, course }: Pick<Question, 'avoidsNightArrival' | 'course'>,
  { latestFinishUnixS }: Pick<AreaAnswer, 'latestFinishUnixS'>,
): string[] {
  return avoidsNightArrival && isNight(course.start, latestFinishUnixS)
    ? ['The time to be back is in the dark, and you asked to arrive in daylight only.']
    : [];
}

/** The engine says so for a route, but not for an area. */
export function describeUncheckedGusts({
  limits,
  windSource,
}: Pick<Question, 'limits' | 'windSource'>): string[] {
  return limits.gustKn !== null && windSource === GFS.name && GFS.gust === undefined
    ? [`Your limit for gusts was not checked, because ${GFS.name} has no gusts here.`]
    : [];
}

async function findArea(job: Job, request: AreaRequest): Promise<AreaAnswer> {
  job.work.onProgress?.({ text: 'Looking where the boat can go', share: null });
  const result = only(await ask(job, 'findAreas', [request]));
  if (result.problem !== null) throw new Error(result.problem);
  return result.answer;
}

/** What to load for a day sail: no boat gets further than half the time at full speed. */
export function daySailRange(
  { boatJson, performanceFactor, motoring, departureUnixS }: Question,
  backByUnixS: number,
): { untilUnixS: number; reachNm: number } {
  const hours = (backByUnixS - departureUnixS) / SECONDS_PER_HOUR;
  if (!(hours > 0)) throw new Error('The time to be back is before the start. Change one of them.');
  const { speeds } = JSON.parse(boatJson) as { speeds: { speeds_kn: number[] }[] };
  const fastestKn = Math.max(...speeds.flatMap(({ speeds_kn }) => speeds_kn)) * performanceFactor;
  const speedKn = Math.max(fastestKn, motoring?.speedKn ?? 0) + CURRENT_KN;
  return { untilUnixS: backByUnixS, reachNm: (hours / 2) * speedKn };
}

export function outAndBack(question: Question, place: Position): Question {
  const { start } = question.course;
  return { ...question, course: { start, marks: [place], finish: start } };
}
