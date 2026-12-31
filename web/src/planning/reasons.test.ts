import { expect, test } from 'vitest';
import { explain, formatSpan, type Compared } from './reasons';

const HOUR_S = 3600;

function route(name: string, hours: number, more: object = {}, averages: object = {}): Compared {
  return {
    name,
    durationS: hours * HOUR_S,
    summary: {
      sailedNm: 200,
      strongestWindKn: 20,
      strongestGustKn: null,
      highestWavesM: null,
      upwindShare: 0.1,
      motoringHours: 0,
      tacks: 0,
      gybes: 0,
      sailChanges: 0,
      ...more,
    },
    averages: { windKn: 12, currentHelpKn: 0, ...averages },
  };
}

test('says how much faster a route is, and why, with the strongest cause first', () => {
  const best = route('Best', 20, { sailedNm: 190, upwindShare: 0.05 });
  const straight = route('Straight', 21.5, { sailedNm: 200, upwindShare: 0.31 });
  expect(explain(best, straight)).toEqual([
    'Best beats Straight by 1h30.',
    'It sails upwind 5 percent of the time, against 31 percent for Straight.',
    'It is 10 miles shorter.',
  ]);
});

test('names wind and current, and leaves out what speaks against the route', () => {
  // 200 miles in 20 hours is 10 kn, so half a knot of current is 5 percent.
  const best = route('Best', 20, { sailedNm: 200 }, { windKn: 15, currentHelpKn: 0.5 });
  const straight = route('Straight', 20.5, { sailedNm: 180 }, { windKn: 12 });
  expect(explain(best, straight)).toEqual([
    'Best beats Straight by 30 minutes.',
    'It has more wind, 15 kn on average against 12.',
    'It gets 0.5 kn more help from the current.',
  ]);
});

test('names no cause that is too small to matter, however it rounds', () => {
  const lead = 'Best beats Straight by 6 minutes.';
  const straight = { sailedNm: 20.45, upwindShare: 0.13 };
  const best = route('Best', 2, { sailedNm: 20, upwindShare: 0.1 }, { windKn: 10.4 });
  expect(explain(best, route('Straight', 2.1, straight, { windKn: 10 }))).toEqual([lead]);
  // 10.6 against 10.4 would read as 11 against 10.
  const windier = route('Best', 2, {}, { windKn: 10.6, currentHelpKn: 0.04 });
  expect(explain(windier, route('Straight', 2.1, {}, { windKn: 10.4 }))).toEqual([lead]);
});

test('names a cause that is small on the passage but large next to the gain', () => {
  // 20 of 1200 miles are 1.7 percent, and the whole gain is 2.7.
  const best = route('Best', 107, { sailedNm: 1200 });
  expect(explain(best, route('Straight', 110, { sailedNm: 1220 }))).toEqual([
    'Best beats Straight by 3h00.',
    'It is 20 miles shorter.',
  ]);
  expect(explain(best, route('Straight', 110, { sailedNm: 1206 }))).toHaveLength(1);
});

test('never says that a route is 0 minutes faster', () => {
  const line = 'Best and Straight are less than a minute apart. That is close.';
  expect(explain(route('Best', 0.5), route('Straight', 0.507))).toEqual([line]);
});

test('never gives more than three lines', () => {
  const best = route(
    'Best',
    20,
    { sailedNm: 150, upwindShare: 0 },
    { windKn: 20, currentHelpKn: 1 },
  );
  expect(explain(best, route('Straight', 30))).toHaveLength(3);
});

test('says that it is close below 1 percent, and nothing else', () => {
  const line = 'Best and Straight are less than 1 percent apart. That is close.';
  expect(explain(route('Best', 100), route('Straight', 100.9, { upwindShare: 1 }))).toEqual([line]);
  expect(explain(route('Best', 100), route('Straight', 101.1))).not.toContain(line);
});

test('writes spans the way a sailor says them', () => {
  expect([59, 60, 3570, 3600, 11400].map(formatSpan)).toEqual([
    '1 minute',
    '1 minute',
    '1h00',
    '1h00',
    '3h10',
  ]);
});
