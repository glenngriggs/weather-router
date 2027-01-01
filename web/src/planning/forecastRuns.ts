/** Whether the forecast is steady: the same question on the newest run and the four before it. */

import { callOnce } from '../engine/engine';
import type { LoadedWind } from '../weather/bestWind';
import { ask, only, type Job } from './job';
import type { RunComparison, RunResult } from './plan';
import { formatSpan } from './reasons';
import { faultsOf, routeRequest } from './routes';
import { sideNames } from './sides';

const OLDER_RUNS = 4;
const SECONDS_PER_MINUTE = 60;

export async function compareRuns(job: Job): Promise<RunComparison> {
  const { area, span, wind: newest } = job.weather;
  const { work, question } = job;
  const { windSource, correctsHabits } = question;
  const winds: LoadedWind[] = [newest];
  const problems: string[] = [];
  for (let older = 1; older <= OLDER_RUNS; older++) {
    work.onProgress?.({ text: `Loading older forecasts, ${older} of ${OLDER_RUNS}`, share: null });
    // The last model reaches furthest and has the fewest runs. The others go back with it.
    const beforeUnixS = (winds.at(-1)?.runs.at(-1)?.timeUnixS ?? 0) - 1;
    try {
      winds.push(
        await callOnce('loadWind', { windSource, correctsHabits, area, span, beforeUnixS }, work),
      );
    } catch (error) {
      work.signal?.throwIfAborted();
      const reason = error instanceof Error ? error.message : String(error);
      problems.push(`Only ${older} forecast runs could be compared. ${reason}`);
      break;
    }
  }

  work.onProgress?.({ text: 'Routing on older forecasts', share: null });
  const request = routeRequest(job.question, { isQuick: true });
  const results = await Promise.all(
    winds.map(async ({ files }) => only(await ask(job, 'sketchRoutes', [request], files))),
  );
  const found = results.flatMap((result) => (result.problem === null ? [result.answer.line] : []));
  const sides = found.length > 0 ? sideNames(found) : [];
  const runs = results.map((result, i): RunResult => {
    const { runs: models = [] } = winds[i] ?? {};
    if (result.problem !== null) return { runs: models, problem: result.problem };
    const { finishUnixS } = result.answer;
    const faults = faultsOf(result.answer, job.question);
    return { runs: models, finishUnixS, faults, side: sides.shift() ?? '', problem: null };
  });
  const notices = new Set([...winds.slice(1).flatMap((wind) => wind.notices), ...problems]);
  return { runs, ...describeRuns(runs), notices: [...notices] };
}

/** One line for the sailor, and whether the best side stayed the same in all runs. */
export function describeRuns(runs: RunResult[]): Pick<RunComparison, 'isSettled' | 'summary'> {
  const sailed = runs.flatMap((run) => (run.problem === null ? [run] : []));
  if (sailed.length < 2) {
    const summary = 'There are too few forecast runs to say whether the choice is settled.';
    return { isSettled: false, summary };
  }
  const arrivals = sailed.map(({ finishUnixS }) => finishUnixS);
  const spreadS = Math.max(...arrivals) - Math.min(...arrivals);
  const moves = `The arrival differs by ${spreadS < SECONDS_PER_MINUTE ? 'less than a minute' : `up to ${formatSpan(spreadS)}`} over ${sailed.length} forecast runs.`;
  const isSettled = new Set(sailed.map(({ side }) => side)).size === 1;
  const side = isSettled
    ? 'The best side is the same in all of them.'
    : 'The best side changes from run to run, so the choice is not settled yet.';
  return { isSettled, summary: `${side} ${moves}` };
}
