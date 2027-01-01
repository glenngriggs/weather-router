/** What the top row asks for, and how it becomes a question for the router. */

import { UTC, isoDay, formatClock, unixTimeOf } from '../format/times';
import { isInside } from '../geometry';
import { looksLikePosition, readPosition } from '../places/coordinates';
import { performanceOf, type Mode } from '../planning/boats';
import type { Question } from '../planning/plan';
import { DEPTH_NAMES } from '../depth/depthNames';
import { formatSpan } from '../planning/reasons';
import type { LeastDepth } from '../land/landFolder';
import type { Position } from '../position';
import type { Storm } from '../warnings/storms';
import { limitsFor, type Boat } from './boats';
import type { Place } from './places';
import { NO_OWN_LIMITS, type Settings } from './settings';

/** A text field for a place. Without a place, the text still has to be looked up. */
export interface PlaceField {
  text: string;
  place: Place | null;
  /** The place before it was moved, to start from if another least depth is chosen. */
  asked: Place | null;
  /** How far the place was moved to get it off the land and out of shallow water. */
  movedNm: number;
  /** What counted as shallow when the place was found. */
  leastDepth: LeastDepth;
  /** Why the place was not found. */
  message: string | null;
}

/** "any" means that the boat only has to get there. */
export type MarkSide = 'port' | 'starboard' | 'any';

export interface MarkField extends PlaceField {
  id: number;
  side: MarkSide;
  /** Then the boat passes the whole island on that side. A mark is never moved to the water. */
  isOnLand: boolean;
}

export interface AreaField {
  id: number;
  /** The corners with a semicolon between them. */
  text: string;
}

/** As the sailor typed it, in the time zone of the start. */
export interface TypedTime {
  day: string;
  clock: string;
}

export interface Form {
  from: PlaceField;
  to: PlaceField;
  boatId: string;
  mode: Mode;
  /** The first time to leave in Departure. */
  leave: TypedTime;
  /** The last time to leave in Departure. */
  last: TypedTime;
  everyHours: 1 | 3;
  /** The clock time to be back from a day sail. */
  backBy: string;
  marks: MarkField[];
  areas: AreaField[];
}

/** All that the planner needs for one press of the button. */
export interface Plan {
  question: Question;
  /** Set in Day sail. The place is null if the sailor only wants to see how far the boat gets. */
  daySail: { backByUnixS: number; place: Position | null } | null;
  /** Those that the sailor wants to keep out of. The question also closes the areas of storms. */
  drawnAreas: Position[][];
  /** Such as a time that does not exist on the day the clocks change. */
  notices: string[];
  /** Why the route cannot keep out of storms, if it cannot. */
  stormNotices: string[];
}

/** The storms there are now. */
export interface KnownStorms {
  storms: Pick<Storm, 'name' | 'closedAreas'>[];
  notices: string[];
}

const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 24 * SECONDS_PER_HOUR;
const FEWEST_CORNERS = 3;
const WHERE = 'Type a name or a position, or click on the chart.';

export function emptyField(): PlaceField {
  return { text: '', place: null, asked: null, movedNm: 0, leastDepth: 'off', message: null };
}

export function emptyMark(id: number): MarkField {
  return { ...emptyField(), id, side: 'port', isOnLand: false };
}

/** The zone in which the times of the top row are typed. */
export function startZone({ from }: Pick<Form, 'from'>, { usesUtc }: Settings): string {
  return usesUtc ? UTC : (from.place?.zone ?? UTC);
}

/** The next full hour, and a day later for the last time to leave. */
export function firstTimes(nowUnixS: number, zone: string): Pick<Form, 'leave' | 'last'> {
  const nextHour = Math.ceil(nowUnixS / SECONDS_PER_HOUR) * SECONDS_PER_HOUR;
  return { leave: typedTime(nextHour, zone), last: typedTime(nextHour + SECONDS_PER_DAY, zone) };
}

export function typedTime(unixS: number, zone: string): TypedTime {
  return { day: isoDay(unixS, zone), clock: formatClock(unixS, zone) };
}

/** The same moments on the clock of another zone. Throws if a time cannot be read. */
export function timesInZone(
  form: Form,
  oldZone: string,
  zone: string,
): Pick<Form, 'leave' | 'last' | 'backBy'> {
  const { leave, last } = form;
  const leaveUnixS = unixTimeOf(leave.day, leave.clock, oldZone).unixS;
  return {
    leave: typedTime(leaveUnixS, zone),
    last: typedTime(unixTimeOf(last.day, last.clock, oldZone).unixS, zone),
    backBy: formatClock(readBackBy(form, leaveUnixS, oldZone).unixS, zone),
  };
}

/** Throws a sentence that says what is missing. All fields with text have to have their place. */
export function toPlan(
  form: Form,
  settings: Settings,
  boat: Boat,
  boatJson: string,
  nowUnixS: number,
): Plan {
  const { mode } = form;
  const zone = startZone(form, settings);
  const start = placeOf(form.from, `There is no start. ${WHERE}`);
  const isDaySail = mode === 'daySail';
  const finish = isDaySail ? null : placeOf(form.to, `There is no finish. ${WHERE}`);
  const leave = unixTimeOf(form.leave.day, form.leave.clock, zone);
  const last = mode === 'departure' ? unixTimeOf(form.last.day, form.last.clock, zone) : null;
  const backBy = isDaySail ? readBackBy(form, leave.unixS, zone) : null;
  const window = last && {
    firstUnixS: leave.unixS,
    lastUnixS: last.unixS,
    everyHours: form.everyHours,
  };
  const own = settings.ownLimits[boat.id] ?? NO_OWN_LIMITS;
  const isRace = mode === 'race';
  const drawnAreas = isRace ? areasOf(form) : [];
  return {
    question: {
      mode,
      course: { start, marks: isRace ? marksOf(form) : [], finish: finish ?? start },
      departureUnixS: leave.unixS,
      window,
      boatJson,
      performanceFactor: performanceOf(boat.check, mode).factor,
      limits: limitsFor(boat, own, mode),
      avoidsNightArrival: !isRace && own.avoidsNightArrival,
      motoring: isRace ? null : own.motoring,
      closedAreas: drawnAreas,
      windSource: settings.windSource,
      correctsHabits: settings.correctsHabits,
      leastDepth: settings.leastDepth,
    },
    daySail: backBy && {
      backByUnixS: backBy.unixS,
      place: form.to.text === '' ? null : placeOf(form.to, WHERE),
    },
    drawnAreas,
    notices: [
      ...[leave, last, backBy].flatMap((time) => time?.notice ?? []),
      ...pastNotice(leave.unixS, nowUnixS),
    ],
    stormNotices: [],
  };
}

function pastNotice(leaveUnixS: number, nowUnixS: number): string[] {
  const agoS = nowUnixS - leaveUnixS;
  if (agoS < SECONDS_PER_HOUR) return [];
  return [`The time to leave was ${formatSpan(agoS)} ago. The route starts then and not now.`];
}

/** Closes the areas of these storms, and no longer those of storms that were known before. */
export function withStorms(plan: Plan, { storms, notices }: KnownStorms): Plan {
  const { start, marks, finish } = plan.question.course;
  const places = [
    { name: 'The start', place: start },
    ...marks.map((place, i) => ({ name: `Mark ${i + 1}`, place })),
    { name: 'The finish', place: finish },
    ...(plan.daySail?.place ? [{ name: 'The place to go to', place: plan.daySail.place }] : []),
  ];
  for (const { name, place } of places) {
    const storm = storms.find((one) => one.closedAreas.some((area) => isInside(place, area)));
    if (storm) {
      throw new Error(
        `${name} is in the area where the center or the gales of ${storm.name} may go. The router looks for no route there.`,
      );
    }
  }
  const stormAreas = storms.flatMap(({ closedAreas }) => closedAreas);
  return {
    ...plan,
    question: { ...plan.question, closedAreas: [...plan.drawnAreas, ...stormAreas] },
    stormNotices: notices,
  };
}

function placeOf({ place }: PlaceField, problem: string): Position {
  if (!place) throw new Error(problem);
  return { latDeg: place.latDeg, lonDeg: place.lonDeg };
}

function marksOf({ marks }: Form) {
  return marks.map((mark, i) => {
    const place = placeOf(mark, `Mark ${i + 1} has no place. ${WHERE} Or remove it.`);
    if (mark.side !== 'any') return { ...place, side: mark.side };
    if (mark.isOnLand) throw new Error(describeMark(mark, i + 1));
    return { ...place, side: null };
  });
}

/** What the boat does at a mark where a sailor could expect something else. */
export function describeMark(
  { place, side, isOnLand, leastDepth }: MarkField,
  number: number,
): string {
  if (!place) return '';
  if (isOnLand) {
    const isDepthOn = leastDepth !== 'off';
    const where = isDepthOn
      ? `is on land or in water that is less than ${DEPTH_NAMES[leastDepth]} deep`
      : 'is on land';
    return side === 'any'
      ? `Mark ${number} ${where}, so the boat cannot go through it. Choose a side, or a place on ${isDepthOn ? 'deeper' : 'the'} water.`
      : `Mark ${number} ${where}. If that is an island${isDepthOn ? ' or a shoal' : ''}, the boat passes it and leaves it to ${side}.`;
  }
  // The list of places has some islands next to where they are.
  return side === 'any' || looksLikePosition(place.label)
    ? ''
    : `Mark ${number} is on the water: the boat passes that point only, not an island next to it. For an island, click on its land.`;
}

function areasOf({ areas }: Form): Position[][] {
  return areas.map(({ text }, i) => {
    const corners = readCorners(text);
    if (corners.length < FEWEST_CORNERS) {
      throw new Error(
        `Area ${i + 1} needs at least 3 corners. Click them on the chart, or remove the area.`,
      );
    }
    return corners;
  });
}

/** Throws if one of the corners is not a position. */
export function readCorners(text: string): Position[] {
  return text
    .split(';')
    .filter((corner) => corner.trim() !== '')
    .map((corner) => readPosition(corner.trim()));
}

/** A time before the start is one on the next day, as after a night out. */
function readBackBy({ backBy, leave }: Form, leaveUnixS: number, zone: string) {
  const sameDay = unixTimeOf(leave.day, backBy, zone);
  if (sameDay.unixS > leaveUnixS) return sameDay;
  return unixTimeOf(isoDay(sameDay.unixS + SECONDS_PER_DAY, zone), backBy, zone);
}
