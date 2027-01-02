/** Turns what the engine says into sentences that also tell what to do. */

import { DEPTH_NAMES, offerLessDepth } from '../depth/depthNames';
import type { LeastDepth } from '../land/landFolder';

/** The words are those of engine/src/route.rs, simulator.rs, plan.rs and land_file.rs. */
const ADVICE: [problem: RegExp, whatToDo: string][] = [
  [/same place$/, 'Move one of them, or add a mark in between.'],
  [/(start|finish) is on land$/, 'Move it to the water.'],
  [/in an area to avoid$/, 'Move it, or change the area.'],
  [/no wind forecast at the start/, 'Choose another time to leave.'],
  [/no wind forecast at the finish/, 'Choose another wind source or a nearer finish.'],
  [/no way over water/, 'Check that no lock, low bridge or area to avoid is in between.'],
  [/forecast ends/, 'Leave sooner, or choose a nearer finish.'],
  [/narrow water around the start/, 'Leave at another time, or start further out.'],
  [/land file/, 'Reload the page.'],
  [/took too long/, 'Try a shorter course.'],
  [
    /no water to pass on that side$/,
    'It may be on the mainland, or other land is close behind it: check the side, or click on another part of the island.',
  ],
  [/cannot be left to one side$/, 'Move the mark, or let the boat pass it on either side.'],
];

/** Around an island these can mean that there is no way on our map. */
const MAY_BE_CLOSED = /forecast ends|no way over water|narrow water/;
const CLOSED_ON_MAP =
  'If a mark is an island, the way around it may be too narrow, or closed on our map as at some bridges and locks. Then try the other side, or leave the mark out.';

/** With shallow water closed these can mean that there is no way deep enough. */
const MAY_BE_SHALLOW =
  /forecast ends|no way over water|narrow water|no water to pass|took too long/;

/** Whether land or shallow water closes the way, in the words of the engine or of `explainProblem`. */
export function isWithoutWay(error: unknown): boolean {
  return String(error).includes('no way over water');
}

export function explainProblem(error: unknown, leastDepth: LeastDepth = 'off'): string {
  const words = error instanceof Error ? error.message : String(error);
  // The engine counts legs from 1. Leg 2 starts at the first mark.
  const [, leg, problem = words] = /^leg (\d+): (.*)$/s.exec(words) ?? [];
  const advice = ADVICE.find(([pattern]) => pattern.test(problem))?.[1];
  const hints = [
    ...(leg && MAY_BE_CLOSED.test(problem) ? [CLOSED_ON_MAP] : []),
    ...(leastDepth === 'off' ? [] : describeShallow(problem, leastDepth)),
  ];
  const sentence = `${problem.charAt(0).toUpperCase()}${problem.slice(1).replace(/\.$/, '')}.`;
  return [leg && `On leg ${leg} of the course:`, sentence, advice, ...hints]
    .filter(Boolean)
    .join(' ');
}

/** The engine takes water that is too shallow for land. */
function describeShallow(problem: string, leastDepth: Exclude<LeastDepth, 'off'>): string[] {
  const name = DEPTH_NAMES[leastDepth];
  const other = `Or ${offerLessDepth(leastDepth)}.`;
  if (problem.endsWith('is on land'))
    return [`Here this can also be water that the charts show as shallower than ${name}. ${other}`];
  return MAY_BE_SHALLOW.test(problem)
    ? [`The charts may leave no way that is ${name} deep. ${other}`]
    : [];
}
