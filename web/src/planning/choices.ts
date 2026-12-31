/** Compares a few choices of route that were each sailed in the wind of every ensemble member. */

import { areClose, describeGap, formatSpan } from './reasons';

/** Null if the boat does not arrive before the forecast ends, or if nobody should sail there. */
export type Sailed = { durationS: number; keepsLimits: boolean } | null;

export interface ChoiceTimes {
  /** Over the members in which every choice arrives safely. Null if there are none. */
  averageS: number | null;
  /** How many members that is. Most of the others are slower, so the true average is longer. */
  averagedMembers: number;
  /** In 8 of 10 members the boat takes at most this long and keeps the limits. Null if it does not. */
  eightInTenS: number | null;
  /** Null if the boat does not arrive safely in some member. */
  worstS: number | null;
  /** From 0 to 1: how often this choice is the fastest that keeps the limits. */
  winShare: number;
  /** From 0 to 1: how often it arrives and keeps the limits. */
  insideLimitsShare: number;
}

const SAFE_SHARE = 0.8;

/** `sailed` has a list for each choice, with one entry for each member. */
export function timesOf(sailed: Sailed[][]): ChoiceTimes[] {
  const memberCount = sailed[0]?.length ?? 0;
  const inside = sailed.map((members) =>
    members.map((member) => (member?.keepsLimits ? member.durationS : Infinity)),
  );
  const winners = Array.from({ length: memberCount }, (_, member) => {
    const times = inside.map((choice) => choice[member] ?? Infinity);
    const fastestS = Math.min(...times);
    return fastestS === Infinity ? -1 : times.indexOf(fastestS);
  });
  const isComparable = (_: Sailed, member: number) => sailed.every((choice) => choice[member]);
  return sailed.map((members, choice) => {
    const durations = members.flatMap((member) => member?.durationS ?? []);
    const compared = members.filter(isComparable).flatMap((member) => member?.durationS ?? []);
    const sorted = (inside[choice] ?? []).toSorted((a, b) => a - b);
    const eightInTenS = sorted[Math.ceil(SAFE_SHARE * memberCount) - 1] ?? Infinity;
    return {
      averageS:
        compared.length === 0 ? null : compared.reduce((sum, s) => sum + s, 0) / compared.length,
      averagedMembers: compared.length,
      eightInTenS: eightInTenS === Infinity ? null : eightInTenS,
      worstS: durations.length < memberCount ? null : Math.max(...durations),
      winShare: winners.filter((winner) => winner === choice).length / memberCount,
      insideLimitsShare: sorted.filter((time) => time < Infinity).length / memberCount,
    };
  });
}

type Measure = 'averageS' | 'eightInTenS';
type NamedChoice = ChoiceTimes & { name: string };

/** Race looks at the average, everybody else at the time that holds in 8 of 10 members. */
export function measureFor(mode: string): Measure {
  return mode === 'race' ? 'averageS' : 'eightInTenS';
}

/** Only a choice that keeps the limits in 8 of 10 members can be picked. */
export function pickChoice<Choice extends ChoiceTimes>(
  choices: Choice[],
  measure: Measure,
): Choice | null {
  return rank(choices, measure)[0] ?? null;
}

function rank<Choice extends ChoiceTimes>(choices: Choice[], measure: Measure): Choice[] {
  const timeOf = (choice: Choice) => choice[measure] ?? Infinity;
  return choices
    .filter((choice) => choice.eightInTenS !== null && timeOf(choice) < Infinity)
    .sort((a, b) => timeOf(a) - timeOf(b));
}

/** At most three lines on the pick, made from the numbers by fixed rules. */
export function explainPick(
  choices: NamedChoice[],
  measure: Measure,
  memberCount: number,
): string[] {
  const inMembers = (share: number) => `${Math.round(share * memberCount)} of ${memberCount}`;
  // Only a race is judged by the average, and it has no limits.
  const inside = measure === 'averageS' ? 'safely before the wind ends' : 'inside your limits';
  const [best, second] = rank(choices, measure);
  if (!best) {
    const [safest] = choices.toSorted((a, b) => b.insideLimitsShare - a.insideLimitsShare);
    return [
      `No choice arrives ${inside} in 8 of 10 members.`,
      ...(safest
        ? [`The best of them, ${safest.name}, does in ${inMembers(safest.insideLimitsShare)}.`]
        : []),
    ];
  }
  const span = (choice: NamedChoice) => formatSpan(choice[measure] ?? NaN);
  const whoArrives = choices.length === 1 ? 'it' : 'every choice';
  const averagedOver =
    best.averagedMembers < memberCount
      ? ` in the ${best.averagedMembers} of ${memberCount} members in which ${whoArrives} arrives safely`
      : '';
  const time =
    measure === 'averageS'
      ? `takes ${span(best)} on average${averagedOver}`
      : `takes at most ${span(best)} in 8 of 10 members`;
  if (choices.length === 1) return ['All members go the same way.', `The boat ${time}.`];
  const first = `The ${best.name} ${time}`;
  const breaking = choices.find(
    (choice) => choice !== best && choice.insideLimitsShare < SAFE_SHARE,
  );
  return [
    second ? `${first}, the ${second.name} ${span(second)}.` : `${first}.`,
    second && areClose(best[measure] ?? NaN, second[measure] ?? NaN)
      ? `That is ${describeGap(best[measure] ?? NaN, second[measure] ?? NaN)}, so the choice is close.`
      : `It is the fastest in ${inMembers(best.winShare)} members.`,
    ...(breaking
      ? [
          `The ${breaking.name} arrives ${inside} in only ${inMembers(breaking.insideLimitsShare)} members.`,
        ]
      : []),
  ];
}
