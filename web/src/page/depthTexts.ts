/** Where a route was checked for depth and where not, in words. */

import type { DepthReport, PartOfRoute } from '../depth/checkDepths';
import { COARSEST_SCALE } from '../depth/chartCoverage';
import { CHARTED_M, DEPTH_NAMES } from '../depth/depthNames';
import { formatDistance } from '../format/units';
import type { LeastDepth } from '../land/landFolder';
import { percent } from '../planning/reasons';
import type { BoardDrafts, Drafts } from './boats';
import type { PartState } from './part.svelte';
import { formatSpec } from './specTexts';
import { formatPeriod } from './warningTexts';

export interface DepthText {
  title: string;
  details: string[];
  /** Only if charts showed enough water all the way. */
  isAllChecked?: true;
  /** Nobody checks them yet. Null if the title says so already. */
  bridges: { title: string; details: string } | null;
}

/** What the sentences are about. The length is null for the area of a day sail. */
export interface Checked {
  leastDepth: LeastDepth;
  lengthNm: number | null;
  zone: string;
}

const NOT_ON_MAP =
  'Rocks, bars and shoals that are always under water are not on our map, so a route can go right over them.';
const NOT_ON_CHARTS =
  'There is no margin for tide, waves or the boat. Rocks between the soundings, shoals that have moved and mistakes of old surveys are not on the charts.';
const COARSE_CHART = `a chart of 1:${COARSEST_SCALE.toLocaleString('en-US')} or finer`;

/** The box with these words, for a link to it. */
export const DEPTH_BOX = 'depth';

/** Whether a depth was asked for that nobody could check, or not yet, or not everywhere. */
export function lacksDepth({ isAllChecked }: DepthText, leastDepth: LeastDepth): boolean {
  return leastDepth !== 'off' && !isAllChecked;
}

/** Until it is known where there are charts, nothing counts as checked. */
export function describeDepth(
  state: PartState<DepthReport>,
  { leastDepth, lengthNm, zone }: Checked,
): DepthText {
  const what = lengthNm === null ? 'area' : 'route';
  const lookAtBridges = (one: string) =>
    `The ${lengthNm === null ? 'boat' : 'route'} can go under ${one} that is too low for your mast. Look at every bridge on a chart.`;
  const bridges = { title: 'Bridges were not checked.', details: lookAtBridges('one') };
  if (leastDepth === 'off') {
    return {
      title: 'Depth and bridges were not checked.',
      details: [
        NOT_ON_MAP,
        'For US waters you can set a least depth in the settings.',
        lookAtBridges('a bridge'),
      ],
      bridges: null,
    };
  }
  if (state.kind === 'failed') {
    return {
      title: 'Take the depth as not checked.',
      details: [`It is not known which waters have a chart. ${state.problem}`, NOT_ON_MAP],
      bridges,
    };
  }
  if (state.kind !== 'done') {
    return {
      title: 'Take the depth as not checked yet.',
      details: ['Looking up which waters have a chart.'],
      bridges,
    };
  }
  const { noChart, coarseChart } = state.value;
  const unchecked = noChart.share + coarseChart.share;
  const gaps = [
    ...describePart(noChart, 'There is no chart', lengthNm, zone),
    ...describePart(
      coarseChart,
      `There is no chart fine enough, so shoals can be missing,`,
      lengthNm,
      zone,
    ),
  ];
  const kept = `keeps out of water that NOAA’s charts show as shallower than ${DEPTH_NAMES[leastDepth]} at low water.`;
  if (gaps.length === 0) {
    return {
      title: `The whole ${what} ${kept}`,
      details: [NOT_ON_CHARTS],
      isAllChecked: true,
      bridges,
    };
  }
  const limit = `We count only ${COARSE_CHART} as a check.`;
  if (isAll(unchecked)) {
    return {
      title: `Depth and bridges were not checked on this ${what}.`,
      details: [...gaps, limit, NOT_ON_MAP, lookAtBridges('a bridge')],
      bridges: null,
    };
  }
  return {
    title: `Depth was checked on only part of this ${what}.`,
    details: [...gaps, limit, `The rest of the ${what} ${kept}`, NOT_ON_CHARTS],
    bridges,
  };
}

export function describeDrafts(name: string, drafts: Drafts): string {
  if ('keelM' in drafts) {
    const spareM = CHARTED_M['12ft'] - drafts.keelM;
    return [
      `The ${name} draws ${formatSpec(drafts.keelM, 'm')}, and its keel cannot come up.`,
      `12 ft leaves ${formatSpec(spareM, 'm')} under it where the chart has the least depth, at low water and without waves.`,
      'In waves, with a heavy load or when the water is lower than on the chart, it is less and the keel can touch.',
    ].join(' ');
  }
  return `With its board down the ${name} draws ${formatSpec(drafts.boardDownM, 'm')}. ${describeHull(drafts)}`;
}

/** The rudder is the deepest part with the board up, so the draft of the hull never stands alone. */
export function describeHull({ hullM, rudder }: BoardDrafts): string {
  const hull = `With the board up the hull draws ${formatSpec(hullM, 'm')}`;
  return rudder
    ? `${hull} and the rudder about ${formatSpec(rudder.depthM, 'm')}, measured on a drawing of the ${rudder.drawingOf}, so yours can differ.`
    : `${hull}. The rudder reaches deeper, but we do not know how deep.`;
}

/** Null if the board can stay down in all water that the router takes as deep enough. */
export function describeBoard(
  drafts: Drafts,
  leastDepth: LeastDepth,
): { title: string; details: string } | null {
  if (!('boardDownM' in drafts)) return null;
  const { boardDownM } = drafts;
  if (leastDepth === 'off' || boardDownM <= CHARTED_M[leastDepth]) return null;
  return {
    title: `In water shallower than ${formatSpec(boardDownM, 'm')} the board has to be partly up.`,
    details:
      'The boat then points worse and makes more leeway, and our speeds are for the board down. If the rudder has to come up too, the boat steers badly.',
  };
}

/** Null if the keel is above the least depth, and for a boat whose board can come up. */
export function describeKeel(name: string, drafts: Drafts, leastDepth: LeastDepth): string | null {
  if (leastDepth === 'off' || !('keelM' in drafts) || drafts.keelM <= CHARTED_M[leastDepth])
    return null;
  return `The keel can run aground. Choose 12 ft as the least depth: the ${name} draws ${formatSpec(drafts.keelM, 'm')}, and ${DEPTH_NAMES[leastDepth]} allows water that is shallower.`;
}

/** About the legs of the saved file. They were cleared, but only where there are charts. */
export function describeLegs(
  state: PartState<DepthReport>,
  { leastDepth, lengthNm }: { leastDepth: LeastDepth; lengthNm: number },
): string {
  if (leastDepth === 'off') {
    return 'Its legs keep off the land, so it has more points than the log. It was not checked for depth, bridges, buoys or traffic.';
  }
  const share =
    state.kind === 'done' ? state.value.noChart.share + state.value.coarseChart.share : 1;
  const where = isAll(share) ? 'The' : `For ${formatDistance(share * lengthNm)} the`;
  const gap = share > 0 ? ` ${where} depth was not checked.` : '';
  return `Its legs keep off the land and out of water charted as shallower than ${DEPTH_NAMES[leastDepth]}, so it has more points than the log.${gap} It was not checked for bridges, buoys or traffic.`;
}

/** For a table with many routes. That depth is off stands above it. */
export function nameDepth(
  report: DepthReport | undefined,
  { leastDepth, lengthNm }: { leastDepth: LeastDepth; lengthNm: number },
): string[] {
  const banks = report && report.banks.share > 0 ? ['crosses shallow banks'] : [];
  if (leastDepth === 'off') return banks;
  if (!report) return ['depth not checked'];
  const share = report.noChart.share + report.coarseChart.share;
  if (share === 0) return banks;
  return [
    ...banks,
    isAll(share)
      ? 'depth not checked'
      : `depth not checked for ${formatDistance(share * lengthNm)}`,
  ];
}

/** Why a route in the Bahamas, the Caribbean or at Bermuda needs a chart. For everybody. */
export function describeBanks(
  { banks, passesBermuda }: DepthReport,
  { zone, isArea }: { zone: string; isArea: boolean },
): string[] {
  const where = isArea
    ? 'Part of this area is over shallow banks.'
    : `The route crosses shallow banks, ${listStretches(banks, zone)}.`;
  return [
    ...(banks.share > 0
      ? [
          `${where} GEBCO, a depth map of the world, has less than 10 m (33 ft) of water there, and it is too coarse near shore to find a safe way. The router does not keep off them. Check every leg on a chart.`,
        ]
      : []),
    ...(passesBermuda
      ? [
          'The reefs of Bermuda reach miles out from the islands and are in none of our files. The router does not keep off them. Check every leg on a chart.',
        ]
      : []),
  ];
}

function describePart(
  part: PartOfRoute,
  what: string,
  lengthNm: number | null,
  zone: string,
): string[] {
  if (part.share === 0) return [];
  if (lengthNm === null)
    return [`${what} in ${part.share < 0.01 ? 'less than 1 percent' : percent(part.share)} of it.`];
  return [`${what} for ${formatDistance(part.share * lengthNm)}: ${listStretches(part, zone)}.`];
}

function listStretches({ stretches }: PartOfRoute, zone: string): string {
  const periods = stretches.map(({ from, until }) =>
    formatPeriod({ fromUnixS: from.timeUnixS, untilUnixS: until.timeUnixS }, zone),
  );
  return [...new Set(periods)].join(', ');
}

/** Rounding must not turn all of it into nearly all. */
function isAll(share: number): boolean {
  return share > 0.999;
}
