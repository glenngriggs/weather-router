/** Asks the planner what one press of the button needs, and in which order. */

import type { Work } from '../engine/engine';
import type {
  DaySailArea,
  Departure,
  DepartureTable,
  Planner,
  Question,
  RouteAnswer,
  SailedDeparture,
} from '../planning/plan';
import { nameDangers } from '../planning/routes';
import type { Position } from '../position';
import { inTime, messageOf } from '../warnings/checked';
import { loadStorms } from '../warnings/storms';
import type { KnownStorms, Plan } from './form';

/** The main result. What is said about it afterwards is in answer.svelte.ts. */
export interface Findings {
  /** Null only for a day sail without a place to go to. */
  route: RouteAnswer | null;
  /** Set in Departure. */
  departures: DepartureTable | null;
  /** Where a day sail can go. */
  area: DaySailArea | null;
  /** How much sooner than asked for a day sail to a place is back. */
  spareS: number | null;
}

const NO_FINDINGS: Findings = { route: null, departures: null, area: null, spareS: null };
/** The route should not wait longer for a server that does not answer. */
const LONGEST_STORM_WAIT_MS = 10_000;

/**
 * `onFirst` gets what a quick search finds, if the full one takes long. Departure takes the best time
 * to leave, unless the sailor has chosen one.
 */
export async function findAnswer(
  planner: Planner,
  { question, daySail }: Plan,
  work: Work,
  onFirst: (findings: Findings) => void,
  chosenDepartureUnixS: number | null = null,
): Promise<Findings> {
  if (daySail?.place) {
    const { place, backByUnixS } = daySail;
    return {
      ...NO_FINDINGS,
      ...(await planner.sailOutAndBack(question, place, backByUnixS, work)),
    };
  }
  if (daySail) {
    const area = await planner.findDaySailArea(question, daySail.backByUnixS, work);
    return { ...NO_FINDINGS, area };
  }
  if (question.window) {
    const departures = await planner.compareDepartures(question, question.window, work);
    const departureUnixS =
      chosenDepartureUnixS ??
      (departures.best ?? closestToLimits(departures.departures)).departureUnixS;
    return findFull({ ...question, departureUnixS }, { ...NO_FINDINGS, departures });
  }
  return findFull(question, NO_FINDINGS);

  async function findFull(asked: Question, others: Findings): Promise<Findings> {
    const show = (route: RouteAnswer) => {
      onFirst({ ...others, route });
    };
    return { ...others, route: await planner.findRoute(asked, work, show) };
  }
}

/** If no departure fits, the one with the least against it, and of those the quickest. */
export function closestToLimits(departures: Departure[]): SailedDeparture {
  const durationS = ({ departureUnixS, finishUnixS }: SailedDeparture) =>
    finishUnixS - departureUnixS;
  const [closest] = departures
    .filter((one) => one.problem === null)
    .toSorted(
      (a, b) =>
        nameDangers(a).length - nameDangers(b).length ||
        a.brokenLimits.length - b.brokenLimits.length ||
        a.uncheckedLimits.length - b.uncheckedLimits.length ||
        durationS(a) - durationS(b),
    );
  if (closest) return closest;
  const problems = [...new Set(departures.flatMap(({ problem }) => problem ?? []))];
  throw new Error(`No departure in this window works. ${problems.join(' ')}`);
}

/** Every storm there is now, with the areas to keep out of. Never fails. */
export async function loadStormAreas(start: Position, nowUnixS: number): Promise<KnownStorms> {
  const loading = loadStorms([{ ...start, timeUnixS: nowUnixS }], nowUnixS);
  try {
    const found = await inTime(loading, LONGEST_STORM_WAIT_MS, 'The storm map');
    // Only the storms count here. What was not checked comes with the warnings for the route.
    return { storms: found.state === 'complete' ? found.found : found.foundSoFar, notices: [] };
  } catch (error) {
    const why = messageOf(error);
    return {
      storms: [],
      notices: [`The router did not know of any storms, so this route may go through one. ${why}`],
    };
  }
}
