/** One finished answer and everything that is worked out about it afterwards. */

import { holdsAll, type WindGrid } from '../chart/windGrid';
import type { ChartWind } from '../chart/windMap';
import type { DepthReport } from '../depth/checkDepths';
import { callOnce, type AreaAnswer, type TrackPoint } from '../engine/engine';
import type { RoutePoint } from '../geometry';
import { checkModels, type ModelChecks } from '../measured/modelCheck';
import { boxAround } from '../passageArea';
import type {
  Comparison,
  EnsembleAnswer,
  EnsembleOffer,
  Planner,
  RunComparison,
  Trials,
} from '../planning/plan';
import { distanceNm, type Position } from '../position';
import { WarningWatch, type RouteWarnings } from '../warnings/routeWarnings';
import type { Whereabouts } from '../warnings/samples';
import type { LatLonBox } from '../weather/cropping';
import { wideBox } from '../weather/wideWind';
import type { Findings } from './askPlanner';
import { loadDrafts, type Boat, type Drafts } from './boats';
import type { Plan } from './form';
import { courseChanges, type CourseChange } from './courseChanges';
import { laylinesTo, type SpeedTable } from './laylines';
import { Part } from './part.svelte';
import type { Place } from './places';
import { SLIDER_STEP_S, stepCount } from './timeScale';

/** What was asked and found. It never changes. */
export interface Basis extends Findings {
  from: Place;
  /** Null for a day sail without a place to go to. */
  to: Place | null;
  boat: Boat;
  plan: Plan;
  /** Set if the sailor pressed a time in the table of Departure. A new forecast then keeps it. */
  chosenDepartureUnixS: number | null;
  /** What a new forecast run changed, if that and not the sailor asked for this. */
  newRun: string | null;
  /** Whether the route is from a quick search that comes before the full one. */
  isFirst: boolean;
}

/** Around the route as far as the weather is loaded, so that the chart has wind next to it too. */
const WIND_MARGIN_SHARE = 0.3;
const SMALLEST_WIND_MARGIN_NM = 60;
/** Warnings for squalls often last no longer than an hour or two. */
const LOOK_AGAIN_AFTER_S = 600;
/** When the page comes back into sight, older ones are looked up at once. */
const LOOK_AGAIN_ON_RETURN_AFTER_S = 60;

export class Answer {
  readonly basis: Basis;
  readonly changes: CourseChange[];
  readonly laylines: [Position, Position][];
  /** Set if this is the saved example. */
  readonly exampleOfUnixS: number | null;

  readonly wind = new Part<WindGrid>();
  /** Coarser, and as far as the chart shows. Null until it is loaded, or if there is none. */
  wideWind = $state.raw<WindGrid | null>(null);
  readonly chartWind: ChartWind | null = $derived(
    this.wind.value && { near: this.wind.value, far: this.wideWind },
  );
  /** Where the route, or the area of a day sail, was checked for depth. */
  readonly depth = new Part<DepthReport>();
  /** What a chosen depth is compared with. Nobody asks for it while the depth is off. */
  readonly drafts = new Part<Drafts>();
  /** The same for each departure in the table, and for each of the other routes. */
  readonly departureDepths = new Part<(DepthReport | undefined)[]>();
  readonly otherDepths = new Part<(DepthReport | undefined)[]>();
  readonly comparison = new Part<Comparison>();
  readonly trials = new Part<Trials>();
  readonly modelChecks = new Part<ModelChecks>();
  readonly runs = new Part<RunComparison>();
  readonly spareArea = new Part<AreaAnswer[]>();
  readonly offer = new Part<EnsembleOffer>();
  readonly ensemble = new Part<EnsembleAnswer>();

  /** Null if nobody has asked for them. */
  warnings = $state.raw<RouteWarnings | null>(null);
  /** Steps of the slider since the start. */
  step = $state(0);

  #stop = new AbortController();
  #warningWatch: WarningWatch | null = null;
  /** What the chart showed last, while the wind for an earlier view is loading. */
  #seen: LatLonBox | null = null;
  #isLoadingWide = false;

  constructor(basis: Basis, exampleOfUnixS: number | null = null) {
    this.basis = basis;
    this.exampleOfUnixS = exampleOfUnixS;
    const { route, plan } = basis;
    // The only mark of a day sail is the place to go to.
    const markNames = plan.daySail ? ['Turn back'] : [];
    this.changes = route ? courseChanges(route.track, route.markPoints, markNames) : [];
    if (plan.question.leastDepth !== 'off')
      void this.drafts.load(this.#stop.signal, () => loadDrafts(basis.boat));
    this.laylines = route && plan.question.mode === 'race' ? findLaylines(basis, route.track) : [];
  }

  get track(): TrackPoint[] {
    return this.basis.route?.track ?? [];
  }

  /** From leaving to arriving, or to the time to be back. */
  get span(): { fromUnixS: number; untilUnixS: number } {
    const { route, area, plan } = this.basis;
    const { departureUnixS } = route ?? plan.question;
    const untilUnixS = route?.finishUnixS ?? area?.latestFinishUnixS ?? departureUnixS;
    return { fromUnixS: departureUnixS, untilUnixS };
  }

  /** The route, or all of the area that the boat can sail in. */
  get whereabouts(): Whereabouts {
    const { area } = this.basis;
    return area ? { places: area.cells, ...this.span } : this.track;
  }

  get lastStep(): number {
    return stepCount(this.span.untilUnixS - this.span.fromUnixS);
  }

  /** The time of the slider. */
  get timeUnixS(): number {
    const { fromUnixS, untilUnixS } = this.span;
    return Math.min(fromUnixS + this.step * SLIDER_STEP_S, untilUnixS);
  }

  moveTo(unixS: number): void {
    const step = Math.round((unixS - this.span.fromUnixS) / SLIDER_STEP_S);
    this.step = Math.max(0, Math.min(step, this.lastStep));
  }

  /** `before` are the warnings of another route in the same waters. */
  async followUp(planner: Planner, before: RouteWarnings | null = null): Promise<void> {
    const { signal } = this.#stop;
    const { route, area } = this.basis;
    const windFiles = route?.windFiles ?? area?.windFiles ?? [];
    const places = route?.track ?? area?.cells ?? [];
    if (places.length === 0) return;
    void this.wind.load(signal, () =>
      callOnce('makeWindGrid', { files: windFiles, box: boxForWind(places), span: this.span }),
    );
    void this.#checkDepths(signal);
    const show = (warnings: RouteWarnings) => {
      this.warnings = warnings;
    };
    this.#warningWatch = new WarningWatch(this.whereabouts, show, before);
    void this.#warningWatch.lookUp(nowUnixS());
    if (route) void this.modelChecks.load(signal, () => checkModels(route.way, nowUnixS()));
    await this.findMoreRoutes(planner);
  }

  /**
   * Loads the wind for all of the chart, once the wind around the route is there. If that fails, the
   * chart says that it has no wind data there, and nothing else is missing.
   */
  async loadWindFor(seen: LatLonBox): Promise<void> {
    this.#seen = seen;
    if (this.#isLoadingWide || this.exampleOfUnixS !== null) return;
    this.#isLoadingWide = true;
    try {
      while (this.#needsWideWind(this.#seen)) {
        const box = wideBox(this.#seen);
        this.#seen = null;
        const { route, area, plan } = this.basis;
        const runs = (route ?? area)?.runs ?? [];
        const { windSource } = plan.question;
        const request = { source: windSource, box, span: this.span, runs, nowUnixS: nowUnixS() };
        this.wideWind = (await callOnce('loadWideWind', request)) ?? this.wideWind;
      }
    } catch (error) {
      console.warn('The wind around the route could not be loaded.', error);
    } finally {
      this.#isLoadingWide = false;
    }
  }

  #needsWideWind(seen: LatLonBox | null): seen is LatLonBox {
    const near = this.wind.value;
    return (
      seen !== null &&
      near !== null &&
      ![near, this.wideWind].some((grid) => grid && holdsAll(grid, seen))
    );
  }

  /** Looks for new warnings if it is time. Nothing happens if nobody has asked for any. */
  refreshWarnings(isReturn: boolean): void {
    const watch = this.#warningWatch;
    const ageS = nowUnixS() - (watch?.startedUnixS ?? Infinity);
    if (ageS >= (isReturn ? LOOK_AGAIN_ON_RETURN_AFTER_S : LOOK_AGAIN_AFTER_S)) {
      void watch?.lookUp(nowUnixS());
    }
  }

  /** Works out what is still missing after a search for another route has ended without one. */
  async goOn(planner: Planner, before: RouteWarnings | null): Promise<void> {
    if (this.basis.isFirst && !this.warnings) await this.followUp(planner, before);
    else await this.findMoreRoutes(planner);
  }

  /**
   * Finds the other routes that are not there yet, in the order in which a sailor needs them. The
   * engine does one thing after the other.
   */
  async findMoreRoutes(planner: Planner): Promise<void> {
    const { route, plan } = this.basis;
    if (!route || this.exampleOfUnixS !== null) return;
    this.#stop = new AbortController();
    const { signal } = this.#stop;
    const question = this.#question;
    if (!this.comparison.value)
      await this.comparison.load(signal, (work) => planner.compareRoutes(question, route, work));
    const { others = [] } = this.comparison.value ?? {};
    if (others.length > 0 && !this.otherDepths.value)
      void this.otherDepths.load(signal, () =>
        this.#reportDepths(others.map((other) => other.route?.track ?? [])),
      );
    if (plan.question.mode === 'daySail' || signal.aborted || this.trials.value) return;
    await this.trials.load(signal, (work) => planner.tryChanges(question, route, work));
  }

  async compareRuns(planner: Planner): Promise<void> {
    await this.runs.load(this.#stop.signal, (work) => planner.compareRuns(this.#question, work));
  }

  async findSpareArea(planner: Planner): Promise<void> {
    const { route } = this.basis;
    if (!route || this.spareArea.state.kind !== 'idle') return;
    await this.spareArea.load(this.#stop.signal, (work) =>
      planner.findSpareArea(this.#question, route, work),
    );
  }

  async offerEnsemble(planner: Planner): Promise<void> {
    const { route } = this.basis;
    if (!route) return;
    await this.offer.load(this.#stop.signal, (work) =>
      planner.offerEnsemble(this.#question, route, work),
    );
  }

  async routeEnsemble(planner: Planner): Promise<void> {
    const offer = this.offer.value;
    if (!offer) return;
    await this.ensemble.load(this.#stop.signal, (work) => planner.routeEnsemble(offer, work));
  }

  async #checkDepths(signal: AbortSignal): Promise<void> {
    const { area, departures } = this.basis;
    const cells = area?.cells.map((cell) => ({ ...cell, timeUnixS: cell.earliestArrivalUnixS }));
    await this.depth.load(signal, async () => {
      const [report] = await this.#reportDepths([cells ?? this.track], cells !== undefined);
      if (!report) throw new Error('There is no route to look up.');
      return report;
    });
    if (!departures) return;
    // In this table only the distance counts and not the time.
    const lines = departures.departures.map((one) =>
      one.problem === null ? one.line.map((place) => ({ ...place, timeUnixS: 0 })) : [],
    );
    await this.departureDepths.load(signal, () => this.#reportDepths(lines));
  }

  /** Nothing for a route that is not there. */
  async #reportDepths(routes: RoutePoint[][], isArea = false) {
    const { leastDepth } = this.basis.plan.question;
    const found = routes.filter((route) => route.length > 0);
    const reports = await callOnce('checkDepths', { leastDepth, routes: found, isArea });
    return routes.map((route) => reports[found.indexOf(route)]);
  }

  /** Stops the search for more routes. It would throw out the weather of a new course. */
  stop(): void {
    this.#stop.abort();
  }

  /** As it was sailed: Departure may have found another time to leave. */
  get #question() {
    const { route, plan } = this.basis;
    const { question, daySail } = plan;
    const departureUnixS = route?.departureUnixS ?? question.departureUnixS;
    const marks = daySail?.place ? [daySail.place] : question.course.marks;
    return { ...question, departureUnixS, course: { ...question.course, marks } };
  }
}

function nowUnixS(): number {
  return Date.now() / 1000;
}

/** Where the chart has the fine wind. Around it comes the coarser one. */
export function boxForWind(places: Position[]): LatLonBox {
  const [first] = places;
  const furthestNm = places.reduce(
    (most, place) => Math.max(most, first ? distanceNm(first, place) : 0),
    0,
  );
  return boxAround(places, Math.max(SMALLEST_WIND_MARGIN_NM, WIND_MARGIN_SHARE * furthestNm));
}

/** The boat passes a mark on the water at 0.05 nm, or a little further off next to a shore. */
const PASSING_NM = 0.2;

/** To each mark and to the finish, in the wind that the boat has when it gets there. */
function findLaylines({ plan, route }: Basis, track: TrackPoint[]): [Position, Position][] {
  const { course, boatJson } = plan.question;
  const table = JSON.parse(boatJson) as SpeedTable;
  const ends = [...course.marks, course.finish];
  const arrivals = [...(route?.markPoints ?? []).map((point) => track[point]), track.at(-1)];
  return ends.flatMap((mark, i) => {
    const arrival = arrivals[i];
    // The boat goes around an island at many places, so there is not one to head for.
    if (!arrival || distanceNm(mark, arrival) > PASSING_NM) return [];
    return laylinesTo(mark, arrivals[i - 1] ?? course.start, arrival, table);
  });
}
