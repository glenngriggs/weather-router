/** A question together with what is needed to answer it. */

import type { CourseWeather, EngineResult, WorkerCalls, Work } from '../engine/engine';
import type { EnginePool } from './enginePool';
import type { Question } from './plan';

export interface Job {
  engines: EnginePool;
  weather: CourseWeather;
  question: Question;
  work: Work;
}

/** The calls that take a list of requests. */
type AskName = 'findRoutes' | 'sketchRoutes' | 'findAreas';

/** Lets one engine answer the requests, in the wind of the course or in another one. */
export function ask<Name extends AskName>(
  { engines, weather, question, work }: Job,
  name: Name,
  requests: WorkerCalls[Name]['input']['requests'],
  wind = weather.wind.files,
): Promise<WorkerCalls[Name]['answer']> {
  const { boatJson, closedAreas } = question;
  const input = { closedAreas, requests } as WorkerCalls[Name]['input'];
  return engines.call({ weather, boatJson, wind }, name, input, work.signal);
}

/** The answer to a single request. */
export function only<Answer>([result]: EngineResult<Answer>[]): EngineResult<Answer> {
  if (!result) throw new Error('The router gave no answer. Reload the page.');
  return result;
}

/** Where the weather comes from, and all that its loaders have to say. */
export function sourcesOf({ wind, current, waves }: CourseWeather) {
  const parts = [wind, current, waves];
  return {
    windFiles: wind.files,
    runs: parts.flatMap(({ runs }) => runs),
    notices: parts.flatMap(({ notices }) => notices),
  };
}
