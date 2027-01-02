/** What the site knows about a boat besides its speeds: starting limits and race checks. */

import type { Limits } from '../engine/engine';

/** What a trip is for. */
export type Mode = 'race' | 'passage' | 'departure' | 'daySail';

/** The limits that a trip with limits starts from. */
export type PassageLimit = 'windKn' | 'gustKn' | 'waveHeightM';

export interface StartingLimit {
  /** Null if nobody gives one. Then the sailor has to. */
  value: number | null;
  why: string;
  source: string | null;
}

/** The part of a file in boats/specs that planning needs. */
export interface BoatSpecs {
  name: string;
  passage_limits?: Record<'wind_kn' | 'gust_kn' | 'wave_height_m', ChosenLimit>;
}

interface ChosenLimit {
  chosen: number | null;
  why: string;
  source?: string;
}

/** One boat in boats/race-checks.json, which race_checks.py writes. */
export interface RaceCheck {
  grade: 'A' | 'B' | null;
  /** Mean error of predicted race times, as a share. Null without enough races. */
  error: number | null;
  races: {
    event: string;
    year: number;
    course: string;
    boats: number;
    real_over_table_time: number;
  }[];
  /**
   * Races that real boats finished and for which the router found no route. They are misses
   * without a number, so they are not in the error. Missing in older files.
   */
  races_without_answer?: number;
  performance: { race: number; passage: number; day_sail: number };
  performance_is_guessed: boolean;
}

export function startingLimits({
  passage_limits: limits,
}: BoatSpecs): Record<PassageLimit, StartingLimit> {
  const read = (limit?: ChosenLimit) => ({
    value: limit?.chosen ?? null,
    why: limit?.why ?? 'We found no limits for this boat.',
    source: limit?.source ?? null,
  });
  return {
    windKn: read(limits?.wind_kn),
    gustKn: read(limits?.gust_kn),
    waveHeightM: read(limits?.wave_height_m),
  };
}

/** What this kind of trip cannot do without. */
const NEEDED: Record<Mode, PassageLimit[]> = {
  race: [],
  passage: ['windKn', 'gustKn', 'waveHeightM'],
  departure: ['windKn', 'gustKn'],
  daySail: ['windKn', 'gustKn'],
};

/** What the sailor has to set first, because nobody gives it for this boat. */
export function missingLimits(limits: Limits, mode: Mode): PassageLimit[] {
  return NEEDED[mode].filter((name) => limits[name] === null);
}

/** The share of the speed table that this kind of crew sails at. */
export function performanceOf(
  { performance, performance_is_guessed }: RaceCheck,
  mode: Mode,
): { factor: number; isGuessed: boolean } {
  const factors: Record<Mode, number> = {
    race: performance.race,
    passage: performance.passage,
    departure: performance.passage,
    daySail: performance.day_sail,
  };
  return { factor: factors[mode], isGuessed: performance_is_guessed };
}
