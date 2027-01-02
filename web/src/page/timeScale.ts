/** The slider below the chart: its steps, and the hours written above it. */

import { UTC, formatClock, formatDay, unixTimeOf, isoDay } from '../format/times';

export const SLIDER_STEP_S = 15 * 60;
const SECONDS_PER_HOUR = 3600;
/** Hours between two labels. */
const LABEL_STEPS = [1, 3, 6, 12, 24, 48, 96];

export interface Tick {
  /** From 0 at the start to 1 at the finish. */
  share: number;
  text: string;
  isDay: boolean;
}

/** At full hours of the clock. The first one is the start itself. */
export function ticksOf(
  { fromUnixS, untilUnixS }: { fromUnixS: number; untilUnixS: number },
  zone: string,
  mostLabels: number,
): Tick[] {
  const hours = (untilUnixS - fromUnixS) / SECONDS_PER_HOUR;
  const step = LABEL_STEPS.find((every) => hours / every <= mostLabels) ?? hours;
  const ticks: Tick[] = [];
  const midnight = unixTimeOf(isoDay(fromUnixS, zone), '00:00', zone).unixS;
  for (let unixS = midnight; unixS < untilUnixS; unixS += SECONDS_PER_HOUR) {
    // Read off the clock, because a day can have 23 or 25 hours.
    const hour = Number(formatClock(unixS, zone).slice(0, 2));
    const daysSince = Math.round((unixS - midnight) / (24 * SECONDS_PER_HOUR));
    const isShown = step >= 24 ? hour === 0 && daysSince % (step / 24) === 0 : hour % step === 0;
    if (!isShown || unixS <= fromUnixS) continue;
    const isDay = hour === 0;
    const text = isDay ? weekday(unixS, zone) : String(hour).padStart(2, '0');
    ticks.push({ share: shareOfSlider({ fromUnixS, untilUnixS }, unixS), text, isDay });
  }
  const start = `${weekday(fromUnixS, zone)} ${formatClock(fromUnixS, zone).replace(/:00$/, '')}`;
  // The first label is longer than the others, and half of the last one must still fit.
  const [startRoom, endRoom] = [1 / mostLabels, 0.25 / mostLabels];
  return [
    { share: 0, text: start, isDay: true },
    ...ticks.filter(({ share }) => share > startRoom && share < 1 - endRoom),
  ];
}

/** Steps of the slider. The last one ends at the finish and can be shorter. */
export function stepCount(durationS: number): number {
  return Math.ceil(durationS / SLIDER_STEP_S);
}

/** Where the slider stands at this time, from 0 to 1. All its steps are equally wide, also the last. */
export function shareOfSlider(
  { fromUnixS, untilUnixS }: { fromUnixS: number; untilUnixS: number },
  unixS: number,
): number {
  const steps = stepCount(untilUnixS - fromUnixS);
  const lastStepUnixS = fromUnixS + (steps - 1) * SLIDER_STEP_S;
  if (unixS <= lastStepUnixS) return (unixS - fromUnixS) / SLIDER_STEP_S / steps;
  return (steps - 1 + (unixS - lastStepUnixS) / (untilUnixS - lastStepUnixS)) / steps;
}

function weekday(unixS: number, zone: string): string {
  return formatDay(unixS, zone).split(' ')[0] ?? '';
}

/** The days a sailor can choose to leave on, from today. */
export function dayChoices(nowUnixS: number, zone: string, count: number) {
  const noon = Date.parse(`${isoDay(nowUnixS, zone)}T12:00Z`) / 1000;
  return Array.from({ length: count }, (_, i) => {
    const day = noon + i * 24 * SECONDS_PER_HOUR;
    return { day: isoDay(day, UTC), label: formatDay(day, UTC) };
  });
}
