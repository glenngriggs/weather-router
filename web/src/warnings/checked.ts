/** Results that cannot hide what is missing. */

import type { RoutePoint } from '../geometry';

/** Something that was not checked, in a sentence for the sailor. */
export interface Gap {
  reason: string;
  /** The part of the route it is about. Left out if that is the whole route. */
  stretch?: Stretch;
}

export interface Stretch {
  from: RoutePoint;
  until: RoutePoint;
}

/**
 * Only a complete result has `found`. So nobody can read an empty list as good weather
 * without having looked at `state` first.
 */
export type Checked<T> =
  | { state: 'complete'; found: T[] }
  | { state: 'incomplete'; foundSoFar: T[]; gaps: [Gap, ...Gap[]] };

export function checked<T>(found: T[], gaps: Gap[]): Checked<T> {
  const [first, ...others] = gaps;
  return first
    ? { state: 'incomplete', foundSoFar: found, gaps: [first, ...others] }
    : { state: 'complete', found };
}

export function nothingChecked(error: unknown): Checked<never> {
  return checked([], [{ reason: messageOf(error) }]);
}

export function messageOf(error: unknown): string {
  // This is what comes of reading a field that is no longer there.
  if (error instanceof TypeError)
    return 'An answer from the weather service has an unknown layout.';
  return error instanceof Error ? error.message : String(error);
}

/** The answer, or an error that says what did not come within this time. */
export function inTime<T>(answer: Promise<T>, longestMs: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${what} did not answer in time.`));
    }, longestMs);
  });
  return Promise.race([answer, tooLate]).finally(() => {
    clearTimeout(timer);
  });
}

/** The parts of the route where every sample has this in common. */
export function stretchesWhere(
  samples: RoutePoint[],
  isPart: (sample: RoutePoint, i: number) => boolean,
): Stretch[] {
  const stretches: Stretch[] = [];
  let open: Stretch | null = null;
  samples.forEach((sample, i) => {
    if (!isPart(sample, i)) {
      open = null;
    } else if (open) {
      open.until = sample;
    } else {
      open = { from: sample, until: sample };
      stretches.push(open);
    }
  });
  return stretches;
}
