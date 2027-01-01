/** What the correction of HRRR's habits did to the wind of an answer. */

import type { TrackPoint } from '../engine/engine';
import { formatWind } from '../format/units';
import { insideEdgeNm } from '../weather/cropping';
import { HABITS, habitAt, partOf, type Habit } from '../weather/habits';
import { HRRR, expectedHours } from '../weather/openMeteoModels';
import type { LambertGrid } from '../weather/windFile';
import type { Position } from '../position';
import type { Basis } from './answer.svelte';

type Asked = Pick<Basis, 'plan' | 'route' | 'area'>;
type Moment = Position & { timeUnixS: number };

const SECONDS_PER_HOUR = 3600;
const HRRR_GRID = HRRR.grid as LambertGrid;
/** These two are in engine/src/best_wind.rs, which fades from one model to the next. */
const MODEL_FADE_HOURS = 6;
const MODEL_FADE_NM = 30;

/** "14 kn from 210 T, raw 15 kn from 218 T". The raw wind is only there where it reads differently. */
export function describeWind(
  point: TrackPoint,
  asked: Asked,
  heading: (trueDeg: number) => string,
): string {
  const text = (windKn: number, fromDeg: number) =>
    `${formatWind(windKn)} from ${heading((fromDeg + 360) % 360)}`;
  const { windKn, windFromDeg } = point;
  const used = text(windKn, windFromDeg);
  const habit = habitUsedAt(point, asked);
  if (!habit) return used;
  const raw = text(windKn / habit.speedFactor, windFromDeg - habit.turnDeg);
  return raw === used ? used : `${used}, raw ${raw}`;
}

/** One sentence for each region where the wind of this answer was corrected. */
export function describeHabits(asked: Asked): string[] {
  const { route, area } = asked;
  const moments =
    route?.track ??
    (area?.cells ?? []).map(({ latDeg, lonDeg, earliestArrivalUnixS }) => ({
      latDeg,
      lonDeg,
      timeUnixS: earliestArrivalUnixS,
    }));
  const names = new Set(moments.map((moment) => habitUsedAt(moment, asked)?.region.name));
  return HABITS.filter(({ region }) => names.has(region.name)).map(describeHabit);
}

function describeHabit({ region, turnDeg, speedFactor }: Habit): string {
  const change =
    turnDeg === 0
      ? `has too much wind, so we took off up to ${((1 - speedFactor) * 100).toFixed(1)} percent`
      : `has the wind too far clockwise, so we turned it back by up to ${Math.abs(turnDeg)} degrees`;
  return `On the ${region.name} HRRR usually ${change}. You can switch this off in the settings.`;
}

/** What was done to the wind here, with the share that HRRR has in it. Null if nothing was. */
function habitUsedAt(moment: Moment, { plan, route, area }: Asked): Habit | null {
  const { runs = [], windFiles = [] } = route ?? area ?? {};
  const run = runs.find(({ model }) => model === HRRR.name);
  if (!plan.question.correctsHabits || !run) return null;
  const hoursAhead = (moment.timeUnixS - run.timeUnixS) / SECONDS_PER_HOUR;
  const habit = habitAt(moment, hoursAhead);
  // With one model there is nothing to fade into.
  const share = windFiles.length === 1 ? 1 : shareOfHrrr(moment, run.timeUnixS, hoursAhead);
  return habit && share > 0 ? partOf(habit, share) : null;
}

function shareOfHrrr(moment: Moment, runTimeUnixS: number, hoursAhead: number): number {
  const runHourUtc = new Date(runTimeUnixS * 1000).getUTCHours();
  const lastHour = expectedHours(HRRR, runHourUtc).at(-1) ?? 0;
  return Math.min(
    1,
    (lastHour - hoursAhead) / MODEL_FADE_HOURS,
    insideEdgeNm(HRRR_GRID, moment) / MODEL_FADE_NM,
  );
}
