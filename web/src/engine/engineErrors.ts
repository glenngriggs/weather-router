/** Turns what the engine says into sentences that also tell what to do. */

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
    'No boat can go around a mark on the mainland: choose an island or a place on the water, or check the side.',
  ],
  [/cannot be left to one side$/, 'Move the mark, or let the boat pass it on either side.'],
];

export function explainProblem(error: unknown): string {
  const words = error instanceof Error ? error.message : String(error);
  // The engine counts legs from 1. Leg 2 starts at the first mark.
  const [, leg, problem = words] = /^leg (\d+): (.*)$/s.exec(words) ?? [];
  const advice = ADVICE.find(([pattern]) => pattern.test(problem))?.[1];
  const sentence = `${problem.charAt(0).toUpperCase()}${problem.slice(1).replace(/\.$/, '')}.`;
  return [leg && `On leg ${leg} of the course:`, sentence, advice].filter(Boolean).join(' ');
}
