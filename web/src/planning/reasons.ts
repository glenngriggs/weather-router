/** Why one route beats another, in short lines made from the numbers by fixed rules. */

import type { Averages, Summary } from '../engine/engine';

/** What two routes are compared by. */
export interface Compared {
  /** As the sailor sees it, such as "Straight". */
  name: string;
  durationS: number;
  summary: Summary;
  averages: Averages;
}

/** Two quick searches of the same passage can differ by this much. */
const CLOSE_SHARE = 0.01;
/** A cause that changes less than this share of the passage is not worth a line, */
const SMALLEST_CAUSE = 0.02;
/** unless it makes up at least this share of the gain. Our own choice. */
const LARGE_PART_OF_GAIN = 1 / 3;
/**
 * Nor is one below these. Two numbers that are this far apart also differ once they are rounded,
 * so no line gives the same number twice.
 */
const SMALLEST = { milesNm: 1, upwindShare: 0.05, windKn: 1, currentHelpKn: 0.1 };
const MOST_LINES = 3;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;

/** A minute is the smallest difference that the page can show. */
export function areClose(aS: number, bS: number): boolean {
  return Math.abs(aS - bS) < Math.max(CLOSE_SHARE * Math.min(aS, bS), SECONDS_PER_MINUTE);
}

/** For times that are close. */
export function describeGap(aS: number, bS: number): string {
  const isShare = Math.abs(aS - bS) < CLOSE_SHARE * Math.min(aS, bS);
  return `less than ${isShare ? '1 percent' : 'a minute'} apart`;
}

/** The first line says how much time lies between them, the others what causes it. */
export function explain(faster: Compared, slower: Compared): string[] {
  const [a, b] = [faster.durationS, slower.durationS];
  if (areClose(a, b)) {
    return [`${faster.name} and ${slower.name} are ${describeGap(a, b)}. That is close.`];
  }
  const lead = `${faster.name} beats ${slower.name} by ${formatSpan(b - a)}.`;
  return [lead, ...causes(faster, slower)].slice(0, MOST_LINES);
}

/** What speaks for the faster route, the strongest cause first. */
function causes(faster: Compared, slower: Compared): string[] {
  const [a, b] = [faster.summary, slower.summary];
  const speedKn = (a.sailedNm / faster.durationS) * SECONDS_PER_MINUTE * MINUTES_PER_HOUR;
  const [windKn, otherWindKn] = [faster.averages.windKn, slower.averages.windKn];
  const shorterNm = b.sailedNm - a.sailedNm;
  const lessUpwind = b.upwindShare - a.upwindShare;
  const helpKn = faster.averages.currentHelpKn - slower.averages.currentHelpKn;
  const gain = (slower.durationS - faster.durationS) / slower.durationS;
  const smallest = Math.min(SMALLEST_CAUSE, LARGE_PART_OF_GAIN * gain);
  const list = [
    {
      matters: shorterNm >= SMALLEST.milesNm,
      share: shorterNm / b.sailedNm,
      line: `It is ${shorterNm.toFixed(0)} ${Math.round(shorterNm) === 1 ? 'mile' : 'miles'} shorter.`,
    },
    {
      matters: lessUpwind >= SMALLEST.upwindShare,
      share: lessUpwind,
      line: `It sails upwind ${percent(a.upwindShare)} of the time, against ${percent(b.upwindShare)} for ${slower.name}.`,
    },
    {
      matters: windKn - otherWindKn >= SMALLEST.windKn,
      share: (windKn - otherWindKn) / otherWindKn,
      line: `It has more wind, ${windKn.toFixed(0)} kn on average against ${otherWindKn.toFixed(0)}.`,
    },
    {
      matters: helpKn >= SMALLEST.currentHelpKn,
      share: helpKn / speedKn,
      line: `It gets ${helpKn.toFixed(1)} kn more help from the current.`,
    },
  ];
  return list
    .filter(({ matters, share }) => matters && share >= smallest)
    .sort((x, y) => y.share - x.share)
    .map(({ line }) => line);
}

/** "26 minutes" or "3h10". */
export function formatSpan(spanS: number): string {
  const minutes = Math.round(spanS / SECONDS_PER_MINUTE);
  if (minutes < MINUTES_PER_HOUR) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  const rest = String(minutes % MINUTES_PER_HOUR).padStart(2, '0');
  return `${Math.floor(minutes / MINUTES_PER_HOUR)}h${rest}`;
}

export function percent(share: number): string {
  return `${Math.round(share * 100)} percent`;
}
