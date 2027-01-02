/** The three or four lines at the top of the logbook. */

import { strongestWindIn, type WindGrid } from '../chart/windGrid';
import type { TrackPoint } from '../engine/engine';
import { formatDayTime, formatDayTimeZone, formatDuration } from '../format/times';
import { formatDistance, formatWind } from '../format/units';
import type { Position } from '../position';
import type { Basis } from './answer.svelte';
import { furthestCell } from './answerTexts';
import { nextChange, type CourseChange } from './courseChanges';
import { knowsAllGusts, strongestWind } from './trackPoints';

export interface AnswerLine {
  term: string;
  value: string;
  /** Written smaller behind the value. */
  detail: string;
}

export interface LineContext {
  changes: CourseChange[];
  /** The next change is the one after this time. */
  timeUnixS: number;
  startZone: string;
  finishZone: string;
  wind: WindGrid | null;
  /** Says where a position is, such as "8 nm W of Ludington". */
  near: (place: Position) => string;
  heading: (trueDeg: number, place: Position, unixS: number) => string;
}

export function answerLines(basis: Basis, context: LineContext): AnswerLine[] {
  return basis.area ? areaLines(basis, basis.area, context) : routeLines(basis, context);
}

function routeLines({ route, plan, spareS }: Basis, context: LineContext): AnswerLine[] {
  if (!route) return [];
  const { startZone, finishZone, near } = context;
  const { departureUnixS, finishUnixS, track, markPoints, summary } = route;
  const { mode } = plan.question;
  const worst = strongestWind(track);
  const turn = spareS === null ? undefined : track[markPoints[0] ?? 0];
  const lines: AnswerLine[] = [
    {
      term: turn ? 'Back' : 'Arrive',
      value: formatDayTimeZone(finishUnixS, finishZone),
      detail: `after ${formatDuration(finishUnixS - departureUnixS)}${spareS === null ? '' : `, ${describeSpare(spareS)}`}`,
    },
    changeLine(context, finishUnixS),
    {
      term: 'Worst wind',
      value: `${formatWind(worst.windKn)}, ${formatDayTime(worst.timeUnixS, startZone)}`,
      detail: `${describeGusts(track, summary.strongestGustKn)}, ${near(worst)}`,
    },
  ];
  if (mode === 'departure') {
    const value = formatDayTimeZone(departureUnixS, startZone);
    lines.unshift({ term: 'Leave', value, detail: '' });
  }
  if (turn) {
    const value = formatDayTimeZone(turn.timeUnixS, startZone);
    lines.unshift({ term: 'Turn', value, detail: near(turn) });
  }
  return lines;
}

function describeGusts(track: TrackPoint[], highestKn: number | null): string {
  if (highestKn === null) return 'gusts not in the forecast';
  return `${knowsAllGusts(track) ? 'gusts to' : 'highest known gust'} ${formatWind(highestKn)}`;
}

function describeSpare(spareS: number): string {
  const span = formatDuration(Math.abs(spareS));
  return spareS < 0 ? `${span} too late` : `${span} to spare`;
}

function changeLine(
  { changes, timeUnixS, startZone, near, heading }: LineContext,
  finishUnixS: number,
): AnswerLine {
  const next = timeUnixS < finishUnixS ? nextChange(changes, timeUnixS) : undefined;
  if (!next) return { term: 'Next change', value: 'none', detail: 'hold this course to the end' };
  const to = heading(next.headingDeg, next, next.timeUnixS);
  return {
    term: 'Next change',
    value: `${formatDayTime(next.timeUnixS, startZone)} to ${to}`,
    detail: `${next.action.toLowerCase()}, ${near(next)}`,
  };
}

function areaLines(
  { plan }: Basis,
  area: NonNullable<Basis['area']>,
  { startZone, wind, near }: LineContext,
): AnswerLine[] {
  const { departureUnixS, course } = plan.question;
  const { latestFinishUnixS, cells } = area;
  const lines: AnswerLine[] = [
    {
      term: 'Back by',
      value: formatDayTimeZone(latestFinishUnixS, startZone),
      detail: `after ${formatDuration(latestFinishUnixS - departureUnixS)}`,
    },
  ];
  const furthest = furthestCell(area, course.start);
  if (furthest) {
    lines.push({
      term: 'Furthest',
      value: `${formatDistance(furthest.milesNm)} out`,
      detail: `${near(furthest)}, there at ${formatDayTime(furthest.earliestArrivalUnixS, startZone)}`,
    });
  }
  const span = { fromUnixS: departureUnixS, untilUnixS: latestFinishUnixS };
  const worst = wind && strongestWindIn(wind, cells, span);
  if (worst) {
    lines.push({
      term: 'Worst wind',
      value: `${formatWind(worst.speedKn)}, ${formatDayTime(worst.unixS, startZone)}`,
      detail: `in the area, ${near(worst)}`,
    });
  }
  return lines;
}
