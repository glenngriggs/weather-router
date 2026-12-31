import { expect, test } from 'vitest';
import { explainPick, measureFor, pickChoice, timesOf, type Sailed } from './choices';

const HOUR_S = 3600;
const kept = (hours: number): Sailed => ({ durationS: hours * HOUR_S, keepsLimits: true });
const broke = (hours: number): Sailed => ({ durationS: hours * HOUR_S, keepsLimits: false });
const hours = (s: number | null | undefined) => (s == null ? s : s / HOUR_S);

/** Fast most of the time, and very slow in 3 of 10 members. */
const NORTH = [10, 10, 10, 10, 10, 10, 10, 20, 20, 20].map(kept);
/** The same in all members, a little slower than the average of the other. */
const SOUTH = [13.5, 13.5, 13.5, 13.5, 13.5, 13.5, 13.5, 13.5, 13.5, 14].map(kept);

function named(...sailed: Sailed[][]) {
  return timesOf(sailed).map((times, i) => ({
    name: ['north side', 'south side'][i] ?? '',
    ...times,
  }));
}

test('works out average, 8 in 10 time, worst case and share of wins', () => {
  const [north, south] = named(NORTH, SOUTH);
  // 7 times 10 and 3 times 20.
  expect(hours(north?.averageS)).toBeCloseTo(13);
  // The eighth of ten.
  expect(hours(north?.eightInTenS)).toBe(20);
  expect(hours(north?.worstS)).toBe(20);
  expect(north?.winShare).toBe(0.7);
  expect(hours(south?.averageS)).toBeCloseTo(13.55);
  expect(hours(south?.eightInTenS)).toBe(13.5);
  expect(south?.winShare).toBe(0.3);
});

test('Race takes the lowest average, Passage the lowest 8 in 10 time', () => {
  const choices = named(NORTH, SOUTH);
  expect(pickChoice(choices, 'averageS')?.name).toBe('north side');
  expect(pickChoice(choices, 'eightInTenS')?.name).toBe('south side');
});

test('looks at the average in a race and at the safe time otherwise', () => {
  expect(measureFor('race')).toBe('averageS');
  expect(measureFor('passage')).toBe('eightInTenS');
});

test('does not pick a choice that breaks the limits in more than 2 of 10 members', () => {
  const fastButRough = [...Array<Sailed>(7).fill(kept(8)), ...Array<Sailed>(3).fill(broke(8))];
  const choices = named(fastButRough, SOUTH);
  expect(choices[0]?.insideLimitsShare).toBe(0.7);
  expect(choices[0]?.eightInTenS).toBeNull();
  expect(pickChoice(choices, 'averageS')?.name).toBe('south side');
  expect(explainPick(choices, 'eightInTenS', 10)).toEqual([
    'The south side takes at most 13h30 in 8 of 10 members.',
    'It is the fastest in 3 of 10 members.',
    'The north side arrives inside your limits in only 7 of 10 members.',
  ]);
});

test('compares averages only where every choice arrives, and gives no worst case otherwise', () => {
  const [north, south] = named([kept(10), null, kept(10)], [kept(12), kept(40), kept(12)]);
  expect(hours(north?.averageS)).toBe(10);
  expect(north?.averagedMembers).toBe(2);
  expect(hours(south?.averageS)).toBe(12);
  expect(north?.worstS).toBeNull();
  expect(hours(south?.worstS)).toBe(40);
});

test('says so when nothing fits', () => {
  const choices = named(Array<Sailed>(10).fill(broke(8)), [
    ...Array<Sailed>(6).fill(broke(9)),
    ...Array<Sailed>(4).fill(kept(9)),
  ]);
  expect(pickChoice(choices, 'eightInTenS')).toBeNull();
  expect(explainPick(choices, 'eightInTenS', 10)).toEqual([
    'No choice arrives inside your limits in 8 of 10 members.',
    'The best of them, south side, does in 4 of 10.',
  ]);
});

test('does not speak of limits in a race, which has none', () => {
  const late = [...Array<Sailed>(7).fill(kept(8)), null, null, null];
  expect(explainPick(named(late), 'averageS', 10)).toEqual([
    'No choice arrives safely before the wind ends in 8 of 10 members.',
    'The best of them, north side, does in 7 of 10.',
  ]);
  expect(explainPick(named(late, SOUTH), 'averageS', 10).at(-1)).toBe(
    'The north side arrives safely before the wind ends in only 7 of 10 members.',
  );
});

test('says of how many members an average is, if it is not all of them', () => {
  const late = [...Array<Sailed>(9).fill(kept(8)), null];
  expect(explainPick(named(late), 'averageS', 10)).toEqual([
    'All members go the same way.',
    'The boat takes 8h00 on average in the 9 of 10 members in which it arrives safely.',
  ]);
  expect(explainPick(named(late, SOUTH), 'averageS', 10)[0]).toBe(
    'The north side takes 8h00 on average in the 9 of 10 members in which every choice arrives safely, the south side 13h30.',
  );
});

test('says that choices are close, and when there is only one', () => {
  const close = named(Array<Sailed>(10).fill(kept(20)), Array<Sailed>(10).fill(kept(20.1)));
  expect(explainPick(close, 'eightInTenS', 10)).toEqual([
    'The north side takes at most 20h00 in 8 of 10 members, the south side 20h06.',
    'That is less than 1 percent apart, so the choice is close.',
  ]);
  expect(explainPick(named(NORTH), 'averageS', 10)).toEqual([
    'All members go the same way.',
    'The boat takes 13h00 on average.',
  ]);
});
