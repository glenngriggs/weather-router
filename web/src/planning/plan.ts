/**
 * Everything the page can ask. A `Planner` loads the weather for a course once and answers all
 * questions about it. Every answer carries `notices`, and the page has to show all of them.
 *
 * Questions go to web workers, so they have to be plain data. In Svelte use `$state.snapshot`.
 *
 * Every call takes `Work`: a way to follow the progress and to stop. A call that is stopped
 * rejects with the reason of the signal. Any other rejection is a sentence for the sailor.
 */

import type {
  AreaAnswer,
  Averages,
  BrokenLimit,
  EngineRouteAnswer,
  EnsembleSize,
  Limits,
  Mark,
  Motoring,
  Summary,
  TrackPoint,
  UncheckedLimit,
  WeatherFiles,
  Work,
} from '../engine/engine';
import type { LeastDepth } from '../land/landFolder';
import type { Position } from '../position';
import type { WindChoice } from '../weather/bestWind';
import {
  daySailRange,
  describeDarkReturn,
  describeUncheckedGusts,
  findDaySailArea,
  findSpareArea,
  outAndBack,
} from './areas';
import type { Mode } from './boats';
import type { ChoiceTimes } from './choices';
import { compareRoutes, tryChanges } from './compareRoutes';
import { CourseCache, type Trips } from './courseCache';
import { compareDepartures, departureTimes } from './departures';
import { EnginePool } from './enginePool';
import { loadMembers, offerEnsemble, routeEnsemble, type LoadedMembers } from './ensemble';
import { findBestRoute } from './findRoute';
import { compareRuns } from './forecastRuns';
import { sourcesOf, type Job } from './job';
import { checkQuestion } from './routes';

export interface Question extends WindChoice {
  /** Passage needs limits for wind, gusts and waves, and asks for those that are missing. */
  mode: Mode;
  course: Course;
  departureUnixS: number;
  /** The weather is loaded for all departures in it, so that each of them can be asked for. */
  window?: DepartureWindow | null;
  /** A file from boats/data as text: the light table for Race, else the loaded one. */
  boatJson: string;
  /** From `performanceOf`. */
  performanceFactor: number;
  limits: Limits;
  /** A route that arrives between sunset and sunrise then breaks a limit. */
  avoidsNightArrival: boolean;
  /** Null if the boat only sails. */
  motoring: Motoring | null;
  /** Areas to keep out of, each as a list of corners: those the sailor drew and those of storms. */
  closedAreas: Position[][];
  /** The route keeps out of water that is shallower on the charts. */
  leastDepth: LeastDepth;
}

export interface Course {
  start: Position;
  marks: Mark[];
  /** The same as the start for a day sail. */
  finish: Position;
}

/** One finished route. */
export interface Route extends Dangers {
  departureUnixS: number;
  finishUnixS: number;
  /** By the search itself. A notice says so if it is far from the other one. */
  searchedFinishUnixS: number;
  track: TrackPoint[];
  /** Empty if the route stays inside all limits. Otherwise no route does, and this is the closest. */
  brokenLimits: AnyBrokenLimit[];
  uncheckedLimits: UncheckedLimit[];
  /** For each mark, the index of the track point at which the boat has passed it. */
  markPoints: number[];
  summary: Summary;
  /** What else to know about this route. */
  notices: string[];
}

/** Why nobody should sail a route. All are empty for one that is safe as far as we know. */
export type Dangers = Pick<EngineRouteAnswer, 'touches' | 'wrongSideMarks' | 'withoutSails'>;

export type AnyBrokenLimit = BrokenLimit | NightArrival;

export interface NightArrival extends Position {
  limit: 'nightArrival';
  timeUnixS: number;
  /** The end of that night. Null if the sun does not come up for days. */
  sunriseUnixS: number | null;
}

export interface RouteAnswer extends Route, Sources {
  /** A short way over water past all marks, for `checkModels`. */
  way: Position[];
  /** Why this is not the route of the full search, in a sentence. Null if it is. */
  origin: string | null;
  /** Time spent on the search itself, without loading. */
  searchMs: number;
}

/** The weather an answer was made with. */
export interface Sources {
  /** The wind, best model first, then the current and the waves. */
  runs: ModelRun[];
  /** The wind itself, best model first, to draw it on the chart. */
  windFiles: WeatherFiles;
}

export interface ModelRun {
  model: string;
  timeUnixS: number;
}

export interface Comparison {
  /** A single model, and the straight way over water. */
  others: OtherRoute[];
  /** At most three lines on why the best route wins. */
  reasons: string[];
  /** The best and the straight way are less than 1 percent apart. */
  isClose: boolean;
  notices: string[];
}

/** Such as "ECMWF only" or "Straight", with the wind it was made with. */
export type OtherRoute = { name: string; runs: ModelRun[] } & (
  { route: Route; problem: null } | { route: null; problem: string }
);

export interface Trials {
  /** Nothing changed, the boat 10 percent slower, the wind 10 percent lighter and stronger. */
  trials: Trial[];
  /** The side of the best route, in the same words. */
  side: string;
  changesSide: boolean;
  /** Says so in words. */
  summary: string;
}

/** The faults are all that speaks against the route, each in a few words. */
export type Trial = { name: string } & (
  { finishUnixS: number; faults: string[]; side: string; problem: null } | { problem: string }
);

/** What the ensemble would cost, to show before `routeEnsemble`. */
export interface EnsembleOffer extends EnsembleSize {
  question: Question;
}

export interface EnsembleAnswer {
  runTimeUnixS: number;
  memberCount: number;
  /** The average on the best routes of the members, over their time. */
  windKn: number;
  choices: RouteChoice[];
  /**
   * Race picks the lowest average time, the other modes the lowest 8 in 10 time. Null if no choice
   * stays inside the limits in 8 of 10 members.
   */
  picked: RouteChoice | null;
  /** The picked choice from a full search in the wind of the question. */
  route: RouteAnswer | null;
  reasons: string[];
  notices: string[];
}

/** One way to go, sailed in the wind of every member. */
export interface RouteChoice extends ChoiceTimes {
  /** Such as "north side". */
  name: string;
  track: Position[];
  /** How many members have their own best route on this side. */
  ownRoutes: number;
}

export interface DepartureWindow {
  firstUnixS: number;
  lastUnixS: number;
  everyHours: 1 | 3;
}

export interface DepartureTable extends Sources {
  departures: Departure[];
  /** Null if none keeps the limits. */
  best: SailedDeparture | null;
  notices: string[];
}

/** Without a track. For that, ask `findRoute` with this departure. */
export type Departure = { departureUnixS: number } & (
  | (Pick<
      Route,
      'finishUnixS' | 'brokenLimits' | 'uncheckedLimits' | 'summary' | 'notices' | keyof Dangers
    > & {
      averages: Averages;
      /** Few points, to look up what is under it. */
      line: Position[];
      problem: null;
    })
  | { problem: string }
);

export type SailedDeparture = Extract<Departure, { problem: null }>;

export interface DaySailArea extends AreaAnswer, Sources {
  notices: string[];
}

export interface DaySail {
  route: RouteAnswer;
  /** How long the boat can stay out longer. Below zero it is late. */
  spareS: number;
}

export interface RunComparison {
  /** Newest first. */
  runs: RunResult[];
  /** False if the best side changes from run to run. */
  isSettled: boolean;
  /** One line that says so. */
  summary: string;
  notices: string[];
}

export type RunResult = { runs: ModelRun[] } & (
  { finishUnixS: number; faults: string[]; side: string; problem: null } | { problem: string }
);

export class Planner {
  readonly #courses = new CourseCache();
  readonly #engines = new EnginePool();
  /** The ensemble that was loaded last. */
  #ensemble: { key: string; members: LoadedMembers } | null = null;

  /**
   * The best route there is. On a long way the full search takes a while, so `onFirst` gets the
   * route of a quick search before it.
   */
  async findRoute(
    question: Question,
    work?: Work,
    onFirst?: (route: RouteAnswer) => void,
  ): Promise<RouteAnswer> {
    return findBestRoute(await this.#prepare(question, work), onFirst);
  }

  /** The best route next to a single model and to the straight way. */
  async compareRoutes(question: Question, best: RouteAnswer, work?: Work): Promise<Comparison> {
    return compareRoutes(await this.#prepareFor(best, question, work), best);
  }

  /** Whether the best side holds if boat or wind are not as expected. */
  async tryChanges(question: Question, best: RouteAnswer, work?: Work): Promise<Trials> {
    return tryChanges(await this.#prepareFor(best, question, work), best);
  }

  /** Looks up the size of the ensemble. Loads no weather of it yet. */
  async offerEnsemble(question: Question, best: RouteAnswer, work?: Work): Promise<EnsembleOffer> {
    return offerEnsemble(await this.#prepareFor(best, question, work), best);
  }

  /** Loads the ensemble and sails every choice through all members. */
  async routeEnsemble(offer: EnsembleOffer, work: Work = {}): Promise<EnsembleAnswer> {
    const job = await this.#prepare(offer.question, work);
    const key = JSON.stringify([offer.area, offer.span, offer.runTimeUnixS]);
    if (this.#ensemble?.key !== key) {
      // Unpacking an ocean takes up to 1 GB, so nothing else should hold memory meanwhile.
      this.#ensemble = null;
      this.#engines.rest();
      const members = await loadMembers(offer, work);
      this.#ensemble = { key, members };
    }
    return routeEnsemble(job, this.#ensemble.members);
  }

  /**
   * Where the boat can be and still finish within 2 percent of the best time. One area for each
   * leg of the course.
   */
  async findSpareArea(question: Question, best: RouteAnswer, work?: Work): Promise<AreaAnswer[]> {
    return findSpareArea(await this.#prepareFor(best, question, work), best);
  }

  /** Where the boat can go from the start and be back in time. The finish is not used. */
  async findDaySailArea(
    question: Question,
    backByUnixS: number,
    work?: Work,
  ): Promise<DaySailArea> {
    const daySail = daySailRange(question, backByUnixS);
    const points = [question.course.start];
    const job = await this.#prepare(question, work, { points, daySail });
    const area = await findDaySailArea(job, backByUnixS);
    const { notices, ...sources } = sourcesOf(job.weather);
    const own = [...describeDarkReturn(question, area), ...describeUncheckedGusts(question)];
    return { ...area, ...sources, notices: [...own, ...notices] };
  }

  /** Out to a place and back to the start. The finish is not used. */
  async sailOutAndBack(
    question: Question,
    place: Position,
    backByUnixS: number,
    work?: Work,
  ): Promise<DaySail> {
    const route = await this.findRoute(outAndBack(question, place), work);
    return { route, spareS: backByUnixS - route.finishUnixS };
  }

  /** Tries every departure in a window. The departure of the question is not used. */
  async compareDepartures(
    question: Question,
    window: DepartureWindow,
    work?: Work,
  ): Promise<DepartureTable> {
    const first = { ...question, departureUnixS: window.firstUnixS, window };
    const times = departureTimes(window);
    return compareDepartures(await this.#prepare(first, work), times);
  }

  /** The same question on the newest run and the four before it. */
  async compareRuns(question: Question, work?: Work): Promise<RunComparison> {
    return compareRuns(await this.#prepare(question, work));
  }

  /**
   * Looks every 10 minutes and calls when a newer run is complete. The next question then loads
   * it, so ask for the route again before the questions that build on it. Returns how to stop.
   */
  watchForNewRuns(onNewRun: (run: ModelRun) => void): () => void {
    return this.#courses.watch(onNewRun);
  }

  /** For what is set against a finished route. That only makes sense in the same forecast. */
  async #prepareFor(best: RouteAnswer, question: Question, work?: Work): Promise<Job> {
    const job = await this.#prepare(question, work);
    if (JSON.stringify(sourcesOf(job.weather).runs) !== JSON.stringify(best.runs)) {
      throw new Error('The forecast has changed since this route. Press Route for a new one.');
    }
    return job;
  }

  async #prepare(question: Question, work: Work = {}, trips: Partial<Trips> = {}): Promise<Job> {
    // A question about an old route must not throw out the weather of a new one.
    work.signal?.throwIfAborted();
    checkQuestion(question);
    const { course, departureUnixS, window, windSource, correctsHabits, leastDepth } = question;
    const weather = await this.#courses.get(
      {
        points: [course.start, ...course.marks, course.finish],
        windSource,
        correctsHabits,
        leastDepth,
        firstDepartureUnixS: window?.firstUnixS ?? departureUnixS,
        lastDepartureUnixS: window?.lastUnixS ?? departureUnixS,
        ...trips,
      },
      work,
    );
    return { engines: this.#engines, weather, question, work };
  }
}
