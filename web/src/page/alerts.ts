/** What the logbook says before anything else: why not to sail this, and what is missing. */

import { explainDeparture } from '../planning/departures';
import { describeDangers } from '../planning/routes';
import type { Answer } from './answer.svelte';
import { describeUncheckedLimit } from './answerTexts';
import { describeBanks } from './depthTexts';
import { describeHabits } from './rawWind';
import { describeStormDangers } from './warningTexts';

type Shown = Pick<Answer, 'basis' | 'whereabouts' | 'warnings' | 'comparison' | 'wind' | 'depth'>;

/** Why nobody should sail this, each in a line of its own. */
export function listDangers(
  { basis: { route, area, plan }, whereabouts, warnings, depth }: Shown,
  zone: string,
): string[] {
  return [
    ...(route ? describeDangers(route, zone, plan.question.leastDepth) : []),
    ...(depth.value ? describeBanks(depth.value, { zone, isArea: area !== null }) : []),
    ...(warnings ? describeStormDangers(warnings, whereabouts, zone) : []),
  ];
}

/** Why it is this route: which search it is from, when to leave, and what else there is. */
export function listReasons(
  { basis: { route, departures }, comparison }: Pick<Shown, 'basis' | 'comparison'>,
  zone: string,
): string[] {
  return [
    ...(route?.origin ? [route.origin] : []),
    ...(departures ? explainDeparture(departures.departures, departures.best, zone) : []),
    ...(comparison.value?.reasons ?? []),
  ];
}

/** Everything that any part had to say, each sentence once. */
export function listNotices({ basis, comparison, wind, depth }: Shown, zone: string): string[] {
  const { plan, route, area, departures } = basis;
  return [
    ...new Set([
      ...plan.notices,
      ...plan.stormNotices,
      ...(route?.notices ?? []),
      ...(area?.notices ?? []),
      ...(departures?.notices ?? []),
      ...describeHabits(basis),
      ...(route?.uncheckedLimits ?? []).map((one) => describeUncheckedLimit(one, zone)),
      ...(comparison.value?.notices ?? []),
      ...(depth.state.kind === 'failed'
        ? [
            `Whether this crosses the banks of the Bahamas or the Caribbean is not known. ${depth.state.problem}`,
          ]
        : []),
      ...(wind.state.kind === 'failed'
        ? [`The wind could not be drawn on the chart. ${wind.state.problem}`]
        : []),
    ]),
  ];
}
