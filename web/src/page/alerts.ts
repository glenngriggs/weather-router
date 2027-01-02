/** What the logbook says before anything else: why not to sail this, and what is missing. */

import { joinNames } from '../format/names';
import { explainDeparture } from '../planning/departures';
import { describeDangers } from '../planning/routes';
import type { Answer } from './answer.svelte';
import { describeDoubt, describeUncheckedLimit } from './answerTexts';
import { describeBanks, describeBoard, describeDepth, describeKeel } from './depthTexts';
import { describeHabits } from './rawWind';
import { coversAll, describeStormDangers, listUncheckedParts } from './warningTexts';

type Shown = Pick<
  Answer,
  'basis' | 'whereabouts' | 'warnings' | 'comparison' | 'wind' | 'depth' | 'drafts'
>;

/**
 * Why nobody should sail this, each in a line of its own. First what the route itself does wrong, then
 * storms, then water that is too shallow for the keel, then banks and reefs that the router does not
 * keep off, then gales. A phone shows only the first one above the chart.
 */
export function listDangers(
  { basis: { boat, route, area, plan }, whereabouts, warnings, depth, drafts }: Shown,
  zone: string,
): string[] {
  const { storms = [], gales = [] } = warnings
    ? describeStormDangers(warnings, whereabouts, zone)
    : {};
  const keel = drafts.value && describeKeel(boat.name, drafts.value, plan.question.leastDepth);
  return [
    ...(route ? describeDangers(route, zone, plan.question.leastDepth) : []),
    ...storms,
    ...(keel ? [keel] : []),
    ...(depth.value ? describeBanks(depth.value, { zone, isArea: area !== null }) : []),
    ...gales,
  ];
}

export const NO_LIMITS_KEPT = 'No route keeps your limits. This is the closest one.';
export const NOT_BACK_IN_TIME = 'The boat is not back in time.';
export const OUTDATED = 'The fields have changed since this answer.';
export const DRAFT_UNKNOWN = 'It is not known how much water the boat needs.';
export const WARNINGS_CAN_COME = 'Do not leave on this answer yet. Warnings can still come.';

/** Everything that speaks against sailing this. On a phone the first one stands above the chart. */
export function listAlarms(answer: Shown, zone: string): string[] {
  const { route, spareS } = answer.basis;
  return [
    ...listDangers(answer, zone),
    ...(route && route.brokenLimits.length > 0 ? [NO_LIMITS_KEPT] : []),
    ...(spareS !== null && spareS < 0 ? [NOT_BACK_IN_TIME] : []),
  ];
}

/** Whether the route on the chart is the last word. */
export function describeFirst(isSearching: boolean): string {
  return isSearching
    ? 'The full search is still running.'
    : 'It is from a quick search. The full one did not finish.';
}

interface Now {
  zone: string;
  isOutdated: boolean;
  isSearching: boolean;
}

/**
 * On a phone these stand above the chart, after the worst danger: what has changed, and what nobody
 * could look at. Only the first words of each, because the logbook has the rest.
 */
export function listShortNotices(answer: Shown, { zone, isOutdated, isSearching }: Now): string[] {
  const { basis, warnings, comparison, drafts } = answer;
  const { route, area, plan, newRun, isFirst } = basis;
  const depth = describeDepth(answer.depth.state, {
    leastDepth: plan.question.leastDepth,
    lengthNm: route?.summary.sailedNm ?? null,
    zone,
  });
  const board = drafts.value && describeBoard(drafts.value, plan.question.leastDepth);
  const unchecked = nameUnchecked(answer);
  const doubt = route && describeDoubt(route, comparison.value?.others ?? []);
  return [
    ...(isOutdated ? [OUTDATED] : []),
    ...(newRun ? [newRun] : []),
    ...(isFirst ? [`First answer. ${describeFirst(isSearching)}`] : []),
    ...(depth.isAllChecked ? [] : [depth.title]),
    ...(depth.bridges ? [depth.bridges.title] : []),
    ...(board ? [board.title] : []),
    ...(drafts.state.kind === 'failed' ? [DRAFT_UNKNOWN] : []),
    ...(warnings ? [] : ['Warnings were not checked.']),
    ...(unchecked ? [`Not checked, or only in part: ${unchecked}.`] : []),
    ...(warnings && !coversAll(warnings)
      ? [`Warnings do not cover the whole ${area ? 'area' : 'route'}.`]
      : []),
    ...(doubt ? [doubt.title] : []),
  ];
}

/** Empty if there is nothing. */
function nameUnchecked({ basis, warnings, depth }: Shown): string {
  return joinNames([
    ...new Set([
      ...(warnings ? listUncheckedParts(warnings) : []),
      // The router could not keep out of storms that it did not know.
      ...(basis.plan.stormNotices.length > 0 ? ['storms'] : []),
      ...(depth.state.kind === 'failed' ? ['shallow banks'] : []),
    ]),
  ]);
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
