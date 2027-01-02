/** All that the page knows and shows. There is one session, and every part of the page gets it. */

import type { Progress } from '../engine/engine';
import { isWithoutWay } from '../engine/engineErrors';
import { formatHeading } from '../format/headings';
import { UTC, formatDayTimeZone, formatZone } from '../format/times';
import { distanceToWayNm } from '../geometry';
import type { LeastDepth } from '../land/landFolder';
import { Planner, type ModelRun } from '../planning/plan';
import type { Position } from '../position';
import { messageOf } from '../warnings/checked';
import type { RouteWarnings } from '../warnings/routeWarnings';
import { Answer, type Basis } from './answer.svelte';
import { findAnswer, loadStormAreas, type Findings } from './askPlanner';
import { boatOf, loadTable } from './boats';
import {
  emptyField,
  emptyMark,
  firstTimes,
  startZone,
  timesInZone,
  toPlan,
  withStorms,
  type Form,
  type Plan,
  type MarkField,
  type PlaceField,
} from './form';
import type { Example } from './exampleFile';
import { describeNear, loadNamedPlaces, type NamedPlace } from './nearPlace';
import {
  lookAtMark,
  moveToFarWater,
  moveToWater,
  placeAt,
  readPlace,
  type FoundWater,
  type Place,
} from './places';
import { AGREEMENT_DATE, NO_OWN_LIMITS, loadSettings, type OwnLimits } from './settings';

const LOOKING_UP: Progress = { text: 'Looking up the places and the storms', share: null };

const OLD_STORMS =
  'The storms could not be looked up again, so this route keeps out of where they were expected before.';

/** Another route whose start, marks and finish are all this close to the last one is in the same waters. */
const SAME_WATERS_NM = 10;

export class Session {
  readonly settings = $state(loadSettings());
  readonly form: Form;
  readonly planner = new Planner();

  /** The last finished answer. It stays until the next one is ready. */
  shown = $state.raw<Answer | null>(null);
  /** Set while the router looks for a route. */
  progress = $state.raw<Progress | null>(null);
  /** Why there is no new route, in a sentence. */
  problem = $state.raw<string | null>(null);

  /** Said when the start has moved to another time zone and the times did not move with it. */
  zoneNotice = $state('');
  /** A depth that waits until NOAA's agreement is accepted. */
  wantedDepth = $state<LeastDepth | null>(null);

  /** Empty until they are loaded. Positions then stand for themselves. */
  #namedPlaces = $state.raw<NamedPlace[]>([]);
  /** The fields that the answer on the chart is for. */
  #asked = $state.raw('');
  /** The fields that the router is looking for now, or was last. */
  #searched = '';
  #stop = new AbortController();
  #lastId = 0;
  /** The zone in which the times of the fields stand. */
  #timesZone = UTC;
  /** The last answer whose warnings were looked up. A first answer has none yet. */
  #watched: Answer | null = null;
  /** The times that the page chose itself. The sailor has set others if they differ. */
  #ownTimes = '';
  /** The start and finish of the example, and its marks, while the fields ask for it. */
  #example: { ends: string; marks: string[] } | null = null;
  /** The start and finish for which one of them got its second choice of water. */
  #farEnds: string | null = null;

  constructor() {
    const form = $state<Form>({
      from: emptyField(),
      to: emptyField(),
      boatId: 'f-27',
      mode: 'race',
      ...firstTimes(Date.now() / 1000, UTC),
      everyHours: 3,
      backBy: '18:00',
      marks: [],
      areas: [],
    });
    this.form = form;
    this.#ownTimes = this.#times();
  }

  get boat() {
    return boatOf(this.form.boatId);
  }

  get ownLimits(): OwnLimits {
    return this.settings.ownLimits[this.form.boatId] ?? NO_OWN_LIMITS;
  }

  /** The time zone of the fields. */
  get zone(): string {
    return startZone(this.form, this.settings);
  }

  /** Whether the route on the chart is no longer the one that the fields ask for. */
  get isOutdated(): boolean {
    const { shown } = this;
    return shown?.exampleOfUnixS === null && this.#asked !== this.#fields();
  }

  startZoneOf({ basis }: Answer): string {
    return this.settings.usesUtc ? UTC : basis.from.zone;
  }

  finishZoneOf({ basis }: Answer): string {
    return this.settings.usesUtc ? UTC : (basis.to ?? basis.from).zone;
  }

  /** Says where this is, such as "8 nm W of Ludington". */
  near(place: Position): string {
    return describeNear(this.#namedPlaces, place);
  }

  heading(trueDeg: number, place: Position, unixS: number): string {
    return formatHeading(trueDeg, this.settings.north, place, unixS);
  }

  async loadNames(): Promise<void> {
    // Without the names the logbook gives positions, which are as good.
    this.#namedPlaces = await loadNamedPlaces().catch(() => []);
  }

  /** The example that is there on the first visit. The fields ask for the same trip from today. */
  showExample({ basis, madeUnixS, comparison, wind }: Example): void {
    const { from, to, boat, plan } = basis;
    const { form } = this;
    form.from = fieldOf(from);
    if (to) form.to = fieldOf(to);
    form.marks = plan.question.course.marks.map((mark) => ({
      ...emptyMark(++this.#lastId),
      ...fieldOf(placeAt(mark)),
      side: mark.side ?? 'any',
    }));
    this.#example = { ends: this.#ends(), marks: form.marks.map(asText) };
    form.boatId = boat.id;
    form.mode = plan.question.mode;
    this.#startFromNow();
    const answer = new Answer(basis, madeUnixS);
    answer.comparison.state = { kind: 'done', value: comparison };
    answer.wind.state = { kind: 'done', value: wind.near };
    answer.wideWind = wind.far;
    this.shown = answer;
  }

  /**
   * After the start or the finish was changed. The marks of the example belong to its trip only, and a
   * trip somewhere else would go around them. One that the sailor has changed stays.
   */
  leaveExample(): void {
    const ends = this.#ends();
    const example = this.#example;
    if (!example || ends === example.ends) return;
    this.form.marks = this.form.marks.filter((mark) => !example.marks.includes(asText(mark)));
    this.#example = null;
  }

  #ends(): string {
    return `${this.form.from.text}\n${this.form.to.text}`;
  }

  /** What the button does. A run that is still going on is stopped. */
  async route(): Promise<void> {
    await this.#run(async (signal) => {
      const { form } = this;
      const { leastDepth } = this.settings;
      const ends = [form.from, form.to];
      if (this.#farEnds !== null && this.#farEnds !== this.#ends()) {
        // For another trip the first choice may be right.
        for (const field of ends) field.place = null;
        this.#farEnds = null;
      }
      const fields = [...ends, ...(form.mode === 'race' ? form.marks : [])];
      for (const field of fields) await settle(field, leastDepth);
      this.followZone();
      try {
        return await this.#search(signal);
      } catch (error) {
        if (signal.aborted || !isWithoutWay(error)) throw error;
        const moves = await findFarWater(ends, leastDepth);
        if (moves.length === 0) throw error;
        signal.throwIfAborted();
        return await this.#searchFrom(moves, signal);
      }
    });
  }

  /** Takes the second choice of water for a start or a finish, and takes it back if it is no help. */
  async #searchFrom(moves: Move[], signal: AbortSignal): Promise<Basis> {
    const before = moves.map(({ field }) => ({
      field,
      found: { place: field.place, movedNm: field.movedNm },
    }));
    for (const { field, found } of moves) Object.assign(field, found);
    this.#farEnds = this.#ends();
    try {
      return await this.#search(signal);
    } catch (error) {
      // After Stop the sailor may have changed the fields, and they still belong together.
      if (!signal.aborted) {
        for (const { field, found } of before) Object.assign(field, found);
        this.#farEnds = null;
      }
      throw error;
    }
  }

  async #search(signal: AbortSignal): Promise<Basis> {
    this.#searched = this.#fields();
    const [asked, settings] = [$state.snapshot(this.form), $state.snapshot(this.settings)];
    const [from, to] = [asked.from.place, asked.to.place];
    if (!from)
      throw new Error('There is no start. Type a name or a position, or click on the chart.');
    const { boat } = this;
    const nowUnixS = Date.now() / 1000;
    const [boatJson, storms] = await Promise.all([
      loadTable(boat, asked.mode),
      loadStormAreas(from, nowUnixS),
    ]);
    const plan = withStorms(toPlan(asked, settings, boat, boatJson, nowUnixS), storms);
    const basis = { from, to, boat, plan, newRun: null, chosenDepartureUnixS: null };
    return this.#findBasis(basis, signal);
  }

  /** Another time to leave from the table of Departure. */
  async showDeparture(departureUnixS: number): Promise<void> {
    const basis = this.shown?.basis;
    if (!basis) return;
    await this.#run(async (signal) => {
      const plan = await withStormsOfNow(basis);
      const { question } = plan;
      const work = this.#work(signal);
      const route = await this.planner.findRoute({ ...question, departureUnixS }, work);
      // The table is only right for the storms that it was made with.
      const isTableOld =
        JSON.stringify(question.closedAreas) !== JSON.stringify(basis.plan.question.closedAreas);
      const departures =
        isTableOld && question.window
          ? await this.planner.compareDepartures(question, question.window, work)
          : basis.departures;
      const chosenDepartureUnixS = departureUnixS;
      return { ...basis, plan, route, departures, chosenDepartureUnixS, isFirst: false };
    });
  }

  /** Draws the way that does best over the whole ensemble. */
  showPicked(): void {
    const { shown } = this;
    const route = shown?.ensemble.value?.route;
    if (!shown || !route) return;
    const next = new Answer({ ...shown.basis, route, isFirst: false });
    next.offer.state = shown.offer.state;
    next.ensemble.state = shown.ensemble.state;
    this.#show(next);
  }

  /** Asks again for what is shown, because there is a newer forecast. */
  async useNewRun({ model, timeUnixS }: ModelRun): Promise<void> {
    const { shown } = this;
    if (shown?.exampleOfUnixS !== null || this.progress) return;
    const { basis } = shown;
    const { timeUnixS: sliderUnixS } = shown;
    await this.#run(async (signal) => {
      const plan = await withStormsOfNow(basis);
      const findings = await findAnswer(
        this.planner,
        plan,
        this.#work(signal),
        () => undefined,
        basis.chosenDepartureUnixS,
      );
      const isMoved = findings.route?.departureUnixS !== basis.route?.departureUnixS;
      const newRun = [
        `A new ${model} run from ${formatDayTimeZone(timeUnixS, UTC)} is complete.`,
        'The route was worked out again with it.',
        ...(isMoved ? ['It leaves at another time now.'] : []),
      ].join(' ');
      return { ...basis, ...findings, plan, newRun, isFirst: false };
    });
    if (this.shown !== shown) this.shown?.moveTo(sliderUnixS);
  }

  /** To be called every minute or so, and when the page comes back into sight. */
  refreshWarnings(isReturn: boolean): void {
    this.shown?.refreshWarnings(isReturn);
  }

  stop(): void {
    this.#stop.abort();
    this.progress = null;
    this.#goOn();
  }

  addMark(place: Position | null = null): void {
    this.form.marks.push(emptyMark(++this.#lastId));
    const mark = this.form.marks.at(-1);
    // The field says what is wrong with the place.
    if (mark && place)
      settle(mark, this.settings.leastDepth, placeAt(place)).catch(() => undefined);
  }

  addArea(): void {
    this.form.areas.push({ id: ++this.#lastId, text: '' });
  }

  /**
   * After the start was changed. Times that the sailor has not touched begin at now again. Others
   * stay as they were typed, also in another zone.
   */
  followZone(): void {
    const { zone } = this;
    if (!this.form.from.place || zone === this.#timesZone) return;
    this.#timesZone = zone;
    this.zoneNotice = '';
    if (this.#times() === this.#ownTimes) this.#startFromNow();
    else {
      const name = formatZone(Date.now() / 1000, zone);
      this.zoneNotice = `The start is in another time zone now. The times stay as you typed them, and count as ${name}.`;
    }
  }

  /** The boat still leaves at the same moment. */
  changeToUtc(usesUtc: boolean): void {
    const { isOutdated, zone: oldZone } = this;
    const isSearched = this.#searched === this.#fields();
    const isOwnTime = this.#times() === this.#ownTimes;
    this.settings.usesUtc = usesUtc;
    this.#timesZone = this.zone;
    this.zoneNotice = '';
    try {
      Object.assign(this.form, timesInZone(this.form, oldZone, this.zone));
    } catch {
      // A time that cannot be read stays as it was typed. Route says what is wrong with it.
    }
    if (isOwnTime) this.#ownTimes = this.#times();
    if (!isOutdated) this.#asked = this.#fields();
    if (isSearched) this.#searched = this.#fields();
  }

  /**
   * Looks for the places again, because a harbor can be too shallow now. Nothing of NOAA's charts may
   * be loaded before the agreement is accepted, so until then the depth is only wanted.
   */
  changeLeastDepth(leastDepth: LeastDepth): void {
    const isAllowed = leastDepth === 'off' || this.settings.acceptedAgreement !== null;
    this.wantedDepth = isAllowed ? null : leastDepth;
    if (!isAllowed) return;
    this.settings.leastDepth = leastDepth;
    for (const field of [this.form.from, this.form.to, ...this.form.marks])
      // The field says what is wrong with the place.
      settle(field, leastDepth).catch(() => undefined);
  }

  acceptAgreement(): void {
    this.settings.acceptedAgreement = AGREEMENT_DATE;
    if (this.wantedDepth) this.changeLeastDepth(this.wantedDepth);
  }

  refuseAgreement(): void {
    this.wantedDepth = null;
  }

  changeOwnLimits(change: Partial<OwnLimits>): void {
    this.settings.ownLimits[this.form.boatId] = { ...this.ownLimits, ...change };
  }

  async #run(find: (signal: AbortSignal) => Promise<Basis>): Promise<void> {
    this.#stop.abort();
    this.shown?.stop();
    const stop = new AbortController();
    this.#stop = stop;
    this.problem = null;
    this.progress = LOOKING_UP;
    try {
      const basis = await find(stop.signal);
      if (stop.signal.aborted) return;
      this.#show(new Answer(basis));
    } catch (error) {
      if (stop.signal.aborted) return;
      this.problem = messageOf(error);
      this.#goOn();
    } finally {
      if (this.#stop === stop) this.progress = null;
    }
  }

  #show(answer: Answer): void {
    const { shown } = this;
    shown?.stop();
    if (shown?.basis.isFirst) answer.moveTo(shown.timeUnixS);
    this.shown = answer;
    void answer.followUp(this.planner, this.#warningsBefore(answer));
    this.#watched = answer;
  }

  /** After a search has ended without a new answer. */
  #goOn(): void {
    const { shown } = this;
    if (!shown) return;
    void shown.goOn(this.planner, this.#warningsBefore(shown));
    if (shown.warnings) this.#watched = shown;
  }

  /** If the warnings cannot be loaded now, those of the last route still count in the same waters. */
  #warningsBefore({ basis }: Answer): RouteWarnings | null {
    const before = this.#watched;
    const way = before ? placesOf(before.basis) : [];
    const isNear = placesOf(basis).every((place) => distanceToWayNm(place, way) <= SAME_WATERS_NM);
    return isNear ? (before?.warnings ?? null) : null;
  }

  /** On a long way a quick search shows its route while the full one is still running. */
  async #findBasis(
    asked: Omit<Basis, keyof Findings | 'isFirst'>,
    signal: AbortSignal,
  ): Promise<Basis> {
    const showFirst = (findings: Findings) => {
      if (signal.aborted) return;
      this.#asked = this.#searched;
      this.shown = new Answer({ ...asked, ...findings, isFirst: true });
    };
    const findings = await findAnswer(this.planner, asked.plan, this.#work(signal), showFirst);
    if (!signal.aborted) this.#asked = this.#searched;
    return { ...asked, ...findings, isFirst: false };
  }

  #work(signal: AbortSignal) {
    const onProgress = (progress: Progress) => {
      if (!signal.aborted) this.progress = progress;
    };
    return { signal, onProgress };
  }

  #startFromNow(): void {
    Object.assign(this.form, firstTimes(Date.now() / 1000, this.zone));
    this.#timesZone = this.zone;
    this.#ownTimes = this.#times();
  }

  #times(): string {
    return JSON.stringify([this.form.leave, this.form.last]);
  }

  /** All that a route depends on, to see whether something was changed. */
  #fields(): string {
    const { from, to, marks, ...others } = this.form;
    const { usesUtc, windSource, correctsHabits, leastDepth } = this.settings;
    const texts = [from, to, ...marks].map(({ text }) => text);
    return JSON.stringify([
      texts,
      marks.map(({ side }) => side),
      others,
      usesUtc,
      windSource,
      correctsHabits,
      leastDepth,
      this.ownLimits,
    ]);
  }
}

interface Move {
  field: PlaceField;
  found: FoundWater;
}

/** The ends that other water could help. A field says so if the rules allow none. */
async function findFarWater(ends: PlaceField[], leastDepth: LeastDepth): Promise<Move[]> {
  const moves = await Promise.all(
    ends.map(async (field) => {
      const { asked, place, text } = field;
      if (!asked || !place) return [];
      try {
        const found = await moveToFarWater(asked, place, leastDepth);
        return found && field.text === text ? [{ field, found }] : [];
      } catch (error) {
        if (field.text === text) Object.assign(field, { place: null, message: messageOf(error) });
        throw error;
      }
    }),
  );
  return moves.flat();
}

function placesOf({ plan: { question, daySail } }: Basis): Position[] {
  const { start, marks, finish } = question.course;
  return [start, ...marks, ...(daySail?.place ? [daySail.place] : []), finish];
}

/** Storms move, so another route for the same trip needs to know where they are now. */
async function withStormsOfNow({ from, plan }: Basis): Promise<Plan> {
  const now = await loadStormAreas(from, Date.now() / 1000);
  const knewStorms = plan.question.closedAreas.length > plan.drawnAreas.length;
  // There are only notices if the storms could not be loaded.
  if (now.notices.length > 0 && knewStorms) return { ...plan, stormNotices: [OLD_STORMS] };
  return withStorms(plan, now);
}

function asText({ text, side }: MarkField): string {
  return `${text}, ${side}`;
}

export function fieldOf(place: Place): PlaceField {
  return { ...emptyField(), text: place.label, place, asked: place };
}

/**
 * Finds the place for the text of a field, or takes the one that was picked. A start or a finish is
 * moved to the water, and the field then says how far. A mark stays where it is, because it can be
 * an island to go around. A field that was changed meanwhile keeps what the sailor typed.
 */
export async function settle(
  field: PlaceField | MarkField,
  leastDepth: LeastDepth,
  picked?: Place,
): Promise<void> {
  if (picked) Object.assign(field, { ...emptyField(), text: picked.label });
  const { text } = field;
  if ((field.place && field.leastDepth === leastDepth) || text.trim() === '') return;
  try {
    const known = field.asked?.label === text ? field.asked : null;
    const asked = picked ?? known ?? (await readPlace(text));
    const look = 'side' in field ? lookAtMark : moveToWater;
    const found = await look(asked, leastDepth);
    if (field.text === text)
      Object.assign(field, { ...found, asked, leastDepth, text: asked.label, message: null });
  } catch (error) {
    if (field.text === text) Object.assign(field, { place: null, message: messageOf(error) });
    throw error;
  }
}
