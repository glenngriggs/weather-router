/** Tries many times to leave and says which one is best. */

import { formatDayTime } from '../format/times';
import { ask, only, sourcesOf, type Job } from './job';
import type { Departure, DepartureTable, DepartureWindow, SailedDeparture } from './plan';
import { areClose, explain, type Compared } from './reasons';
import { brokenLimitsOf, dangersOf, nameDangers, noticesOf, routeRequest } from './routes';

const SECONDS_PER_HOUR = 3600;

export function departureTimes({ firstUnixS, lastUnixS, everyHours }: DepartureWindow): number[] {
  if (!(firstUnixS <= lastUnixS)) {
    throw new Error('The last time to leave is before the first one. Change one of them.');
  }
  const stepS = everyHours * SECONDS_PER_HOUR;
  const count = Math.floor((lastUnixS - firstUnixS) / stepS) + 1;
  return Array.from({ length: count }, (_, i) => firstUnixS + i * stepS);
}

export async function compareDepartures(job: Job, times: number[]): Promise<DepartureTable> {
  const { weather, work } = job;
  let done = 0;
  const departures = await Promise.all(
    times.map(async (departureUnixS) => {
      const departure = await tryDeparture(job, departureUnixS);
      done++;
      const text = `Trying ${times.length} times to leave`;
      work.onProgress?.({ text, share: done / times.length });
      return departure;
    }),
  );
  const best = pickDeparture(departures);
  return { departures, best, ...sourcesOf(weather) };
}

async function tryDeparture(job: Job, departureUnixS: number): Promise<Departure> {
  const question = { ...job.question, departureUnixS };
  const request = routeRequest(question, { isQuick: true });
  const result = only(await ask(job, 'sketchRoutes', [request]));
  if (result.problem !== null) return { departureUnixS, problem: result.problem };
  const { finishUnixS, summary, averages, line } = result.answer;
  return {
    departureUnixS,
    finishUnixS,
    brokenLimits: brokenLimitsOf(result.answer, question),
    uncheckedLimits: result.answer.uncheckedLimits,
    ...dangersOf(result.answer),
    summary,
    averages,
    line,
    notices: noticesOf(result.answer, departureUnixS),
    problem: null,
  };
}

/**
 * The first departure that is less than 1 percent slower than the fastest one, because quick
 * searches cannot tell those apart. It has to keep all limits and be safe to sail. One whose
 * limits could not be checked is only picked if there is no other.
 */
export function pickDeparture(departures: Departure[]): SailedDeparture | null {
  const sailable = sailableOf(departures);
  const fastestS = Math.min(...sailable.map(durationOf));
  return sailable.find((departure) => areClose(durationOf(departure), fastestS)) ?? null;
}

function sailableOf(departures: Departure[]): SailedDeparture[] {
  const sailable = departures.filter(isSailable);
  const checked = sailable.filter(isChecked);
  return checked.length > 0 ? checked : sailable;
}

function isChecked({ uncheckedLimits }: SailedDeparture): boolean {
  return uncheckedLimits.length === 0;
}

function isSailable(departure: Departure): departure is SailedDeparture {
  return (
    departure.problem === null &&
    departure.brokenLimits.length === 0 &&
    nameDangers(departure).length === 0
  );
}

/**
 * At most three lines, with the times in this zone. The best one is set against leaving at the
 * first time, or against the slowest.
 */
export function explainDeparture(
  departures: Departure[],
  best: SailedDeparture | null,
  zone: string,
): string[] {
  const sailed = departures.filter((departure) => departure.problem === null);
  if (!best) {
    const why =
      sailed.length === 0 ? 'has a route' : 'keeps your limits on a route that is safe to sail';
    return [`None of the ${departures.length} times to leave ${why}.`];
  }
  const sailable = sailableOf(departures);
  const slowest = sailable.reduce((a, b) => (durationOf(b) > durationOf(a) ? b : a), best);
  const [first] = departures;
  const other = sailable.find((one) => one === first && one !== best) ?? slowest;
  const breaking = sailed.filter((departure) => !isSailable(departure)).length;
  const [breaks, is] = breaking === 1 ? ['breaks', 'is'] : ['break', 'are'];
  const count = `${breaking} of the ${departures.length} times to leave`;
  const limitLine = breaking > 0 ? [`${count} ${breaks} a limit or ${is} not safe to sail.`] : [];
  const limitLines = [...limitLine, ...describeUnchecked(sailed.filter(isSailable))];
  if (other === best) return ['It is the only time to leave that fits.', ...limitLines];
  const [lead = '', ...causes] = explain(comparable(best, 'Leaving '), comparable(other));
  return [lead, ...limitLines, ...causes].slice(0, 3);

  function comparable(departure: SailedDeparture, before = ''): Compared {
    const name = `${before}${formatDayTime(departure.departureUnixS, zone)}`;
    const { summary, averages } = departure;
    return { name, durationS: durationOf(departure), summary, averages };
  }
}

function describeUnchecked(sailable: SailedDeparture[]): string[] {
  const unchecked = sailable.filter((departure) => !isChecked(departure)).length;
  if (unchecked === 0) return [];
  return [
    unchecked === sailable.length
      ? 'For none of the times to leave could every limit be checked.'
      : `For ${unchecked} of the ${sailable.length} times to leave, not every limit could be checked.`,
  ];
}

function durationOf({ finishUnixS, departureUnixS }: SailedDeparture): number {
  return finishUnixS - departureUnixS;
}
