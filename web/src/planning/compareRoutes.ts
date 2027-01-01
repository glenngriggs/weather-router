/** Puts the best route next to others: a single model, the straight way, a slower boat. */

import { callOnce, type EngineRouteRequest } from '../engine/engine';
import { averagesOf } from '../engine/routeSketch';
import type { LoadedWind } from '../weather/bestWind';
import { isSurelyFaster, straightBand } from './findRoute';
import { ask, only, type Job } from './job';
import type { Comparison, OtherRoute, Route, RouteAnswer, Trial, Trials } from './plan';
import { areClose, explain, formatSpan, type Compared } from './reasons';
import { faultsAgainst, faultsOf, routeRequest, toRoute } from './routes';
import { ONE_SIDE, sideNames } from './sides';

const MOST_LINES = 3;

const CHANGES = [
  // A quick search can take another side than the full one. This one tells that from a real change.
  { name: 'Nothing changed', boat: 1, wind: 1 },
  { name: 'Boat 10 percent slower', boat: 0.9, wind: 1 },
  { name: 'Wind 10 percent lighter', boat: 1, wind: 0.9 },
  { name: 'Wind 10 percent stronger', boat: 1, wind: 1.1 },
];

export async function compareRoutes(job: Job, best: RouteAnswer): Promise<Comparison> {
  const [single, straight] = await Promise.all([
    findSingleModelRoute(job),
    findOther(job, 'Straight', job.weather.wind, straightBand(job)),
  ]);
  const modelLines = single.other.route
    ? [describeModel(single.model, single.other.route, best)]
    : [];
  const { reasons, isClose } = compareWithStraight(best, straight.route);
  return {
    others: [single.other, straight],
    reasons: [...reasons.slice(0, MOST_LINES - modelLines.length), ...modelLines],
    isClose,
    notices: single.notices,
  };
}

/**
 * The last model is the one that covers the whole passage. If the best wind is that model alone,
 * another one gives the second opinion.
 */
async function findSingleModelRoute(job: Job) {
  const { area, span, wind } = job.weather;
  const last = wind.runs.at(-1)?.model;
  if (wind.files.length > 1 && last) {
    const part = { files: wind.files.slice(-1), runs: wind.runs.slice(-1) };
    return { model: last, other: await findOther(job, `${last} only`, part), notices: [] };
  }
  const model = last === 'ECMWF' ? 'GFS' : 'ECMWF';
  const name = `${model} only`;
  try {
    const request = {
      windSource: model,
      correctsHabits: false,
      area,
      span,
      beforeUnixS: Date.now() / 1000,
    } as const;
    const second = await callOnce('loadWind', request, job.work);
    return { model, other: await findOther(job, name, second), notices: second.notices };
  } catch (error) {
    job.work.signal?.throwIfAborted();
    const problem = error instanceof Error ? error.message : String(error);
    return { model, other: { name, route: null, problem, runs: [] }, notices: [] };
  }
}

async function findOther(
  job: Job,
  name: string,
  { files, runs }: Pick<LoadedWind, 'files' | 'runs'>,
  more?: Partial<EngineRouteRequest>,
): Promise<OtherRoute> {
  const requests = [routeRequest(job.question, more)];
  const result = only(await ask(job, 'findRoutes', requests, files));
  if (result.problem !== null) return { name, runs, route: null, problem: result.problem };
  return { name, runs, route: toRoute(result.answer, job.question), problem: null };
}

export function compareWithStraight(
  best: Route & Pick<RouteAnswer, 'origin'>,
  straight: Route | null,
) {
  if (!straight) {
    return {
      reasons: ['There is no straight way to compare with: land or the wind is against it.'],
      isClose: false,
    };
  }
  // Best is the straight way itself, and its origin has said so.
  if (best.origin && best.finishUnixS === straight.finishUnixS) {
    return { reasons: [], isClose: true };
  }
  const [a, b] = [comparable('Best', best), comparable('Straight', straight)];
  const isClose = areClose(a.durationS, b.durationS);
  if (!isClose && b.durationS < a.durationS) {
    const saved = formatSpan(a.durationS - b.durationS);
    const faults = faultsAgainst(best, straight).join(', ');
    const doubt = isSurelyFaster(straight, best)
      ? ''
      : ' But its check gives a later time, so that is not certain.';
    const advice = faults === '' ? doubt : ` Do not take it: ${faults}.`;
    return { reasons: [`Straight is ${saved} faster.${advice}`], isClose };
  }
  return { reasons: explain(a, b), isClose };
}

/** Another model is another forecast, so its time does not say which of the two routes is better. */
function describeModel(model: string, other: Route, best: Route): string {
  const laterS = other.finishUnixS - best.finishUnixS;
  const time = areClose(durationOf(other), durationOf(best))
    ? 'at about the same time'
    : `${formatSpan(Math.abs(laterS))} ${laterS > 0 ? 'later' : 'sooner'}`;
  const [bestSide, otherSide] = sideNames([best.track, other.track]);
  const side = bestSide === otherSide ? '' : `, by the ${otherSide}`;
  return `With the wind of ${model} alone the boat arrives ${time}${side}.`;
}

function comparable(name: string, route: Route): Compared {
  const { summary, track } = route;
  return { name, durationS: durationOf(route), summary, averages: averagesOf(track) };
}

function durationOf({ finishUnixS, departureUnixS }: Route): number {
  return finishUnixS - departureUnixS;
}

export async function tryChanges(job: Job, best: RouteAnswer): Promise<Trials> {
  const { question } = job;
  const results = await Promise.all(
    CHANGES.map(async ({ boat, wind }) => {
      const performanceFactor = question.performanceFactor * boat;
      const request = routeRequest(question, {
        performanceFactor,
        windFactor: wind,
        isQuick: true,
      });
      return only(await ask(job, 'sketchRoutes', [request]));
    }),
  );
  const lines = results.map((result) => (result.problem === null ? result.answer.line : null));
  const found = lines.filter((line) => line !== null);
  const [side = ONE_SIDE, ...foundSides] = sideNames([best.track, ...found]);
  const trials = results.map((result, i): Trial => {
    const name = CHANGES[i]?.name ?? '';
    if (result.problem !== null) return { name, problem: result.problem };
    const { finishUnixS } = result.answer;
    const faults = faultsOf(result.answer, question);
    return { name, problem: null, finishUnixS, faults, side: foundSides.shift() ?? side };
  });
  return { side, trials, ...describeTrials(trials, side) };
}

/** The first trial is the one with nothing changed. */
export function describeTrials(trials: Trial[], bestSide: string) {
  const [unchanged] = trials;
  const sideNow = unchanged?.problem === null ? unchanged.side : bestSide;
  const failed = trials.filter(({ problem }) => problem !== null).map(({ name }) => name);
  const moved = trials.flatMap((trial) =>
    trial.problem === null && trial.side !== sideNow ? [`${trial.name}: ${trial.side}.`] : [],
  );
  const lines = [
    ...(sideNow !== bestSide
      ? [
          `The best route goes by the ${bestSide}, but these quick searches take the ${sideNow} even with nothing changed. The two are close.`,
        ]
      : []),
    ...(moved.length > 0 ? [`The best side changes from ${sideNow}.`, ...moved] : []),
    ...(failed.length > 0 ? [`There is no route for: ${failed.join(', ')}.`] : []),
  ];
  const isSame = lines.length === 0;
  const same = 'The best side stays the same if boat or wind differ by 10 percent.';
  return { changesSide: moved.length > 0, summary: isSame ? same : lines.join(' ') };
}
