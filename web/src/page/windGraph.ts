/** The wind along the route over time, as shapes for the small graph above the slider. */

import { WIND_STEPS_KN } from '../chart/shading';
import type { TrackPoint } from '../engine/engine';
import { strongestWind } from './trackPoints';

export type WindPoint = Pick<TrackPoint, 'timeUnixS' | 'windKn' | 'gustKn'>;

export interface WindGraph {
  wind: string;
  /** In parts, because gusts that are not known leave a gap. */
  gusts: string;
  /** Under the line, one shape for each time in which the wind stays within a step of the chart. */
  steps: { knots: number; path: string }[];
  /** Levels with a line of their own. */
  grid: { knots: number; y: number }[];
  highest: { x: number; y: number; knots: number };
}

export interface Size {
  widthPx: number;
  heightPx: number;
  /** Above the highest wind, for its number. */
  roomPx: number;
}

/** Light wind stays low in the graph. */
const LEAST_TOP_KN = 15;
const GRID_KN = [5, 10, 20, 30, 50];
/** Closer lines would bring their numbers too close together. */
const GRID_EVERY_PX = 13;

/** `shareOf` tells where a time is, from 0 to 1. */
export function drawWindGraph(
  track: WindPoint[],
  shareOf: (unixS: number) => number,
  { widthPx, heightPx, roomPx }: Size,
): WindGraph {
  const highest = strongestWind(track);
  const topKn = Math.max(LEAST_TOP_KN, ...track.map(({ windKn, gustKn }) => gustKn ?? windKn));
  const pxPerKn = Math.min(
    (heightPx - roomPx) / Math.max(LEAST_TOP_KN, highest.windKn),
    (heightPx - 1) / topKn,
  );
  const xOf = (unixS: number) => round(shareOf(unixS) * widthPx);
  const yOf = (knots: number) => round(heightPx - knots * pxPerKn);
  const line = (points: { timeUnixS: number; knots: number }[]) =>
    points.map(({ timeUnixS, knots }, i) => `${i ? 'L' : 'M'}${xOf(timeUnixS)} ${yOf(knots)}`);

  const wind = track.map(({ timeUnixS, windKn }) => ({ timeUnixS, knots: windKn }));
  const gusts = track.reduce<(typeof wind)[]>(
    (parts, { timeUnixS, gustKn }) => {
      if (gustKn === null) parts.push([]);
      else parts.at(-1)?.push({ timeUnixS, knots: gustKn });
      return parts;
    },
    [[]],
  );
  const every = GRID_KN.find((knots) => knots * pxPerKn >= GRID_EVERY_PX) ?? topKn;
  const levels = Array.from({ length: Math.floor(topKn / every) }, (_, i) => (i + 1) * every);
  return {
    wind: line(wind).join(''),
    gusts: gusts.flatMap(line).join(''),
    steps: splitAtSteps(wind).map(({ knots, points }) => {
      const [first, last] = [points[0], points.at(-1)];
      const ends = first && last ? `V${heightPx}H${xOf(first.timeUnixS)}z` : '';
      return { knots, path: line(points).join('') + ends };
    }),
    grid: levels.map((knots) => ({ knots, y: yOf(knots) })),
    highest: {
      x: xOf(highest.timeUnixS),
      y: yOf(highest.windKn),
      knots: highest.windKn,
    },
  };
}

/** Where the line crosses a step, one part ends and the next begins. Under the first step is none. */
function splitAtSteps(line: { timeUnixS: number; knots: number }[]) {
  const stepOf = (knots: number) => WIND_STEPS_KN.findLast((step) => knots >= step) ?? 0;
  const parts: { knots: number; points: typeof line }[] = [];
  line.slice(1).forEach((to, i) => {
    const from = line[i] ?? to;
    const crossings = WIND_STEPS_KN.filter(
      (step) => step > Math.min(from.knots, to.knots) && step < Math.max(from.knots, to.knots),
    ).map((knots) => {
      const share = (knots - from.knots) / (to.knots - from.knots);
      return { timeUnixS: from.timeUnixS + share * (to.timeUnixS - from.timeUnixS), knots };
    });
    if (to.knots < from.knots) crossings.reverse();
    const points = [from, ...crossings, to];
    points.slice(1).forEach((end, j) => {
      const start = points[j] ?? end;
      const knots = stepOf((start.knots + end.knots) / 2);
      const last = parts.at(-1);
      if (last?.knots === knots) last.points.push(end);
      else parts.push({ knots, points: [start, end] });
    });
  });
  return parts.filter(({ knots }) => knots > 0);
}

function round(value: number): number {
  return Number(value.toFixed(1));
}
