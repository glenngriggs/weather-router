import { expect, test } from 'vitest';
import type { Position } from '../position';
import { groupBySide, sideNames } from './sides';

const START = { latDeg: 0, lonDeg: 0 };
/** 240 miles east of the start. */
const FINISH = { latDeg: 0, lonDeg: 4 };

/** From start to finish by way of a point in the middle, this many miles to the north. */
const by = (northNm: number): Position[] => [START, { latDeg: northNm / 60, lonDeg: 2 }, FINISH];

/** The same way with tacks of 10 miles to each side. */
function tacking(northNm: number): Position[] {
  const places = [START];
  for (let i = 1; i < 20; i++) {
    const share = 1 - Math.abs(i / 10 - 1);
    const tackNm = i % 2 === 0 ? 10 : -10;
    places.push({ latDeg: (share * northNm + tackNm) / 60, lonDeg: i / 5 });
  }
  return [...places, FINISH];
}

test('tells the north side from the south side', () => {
  const sides = groupBySide([by(30), by(-30), by(34), by(-32), by(-28)]);
  expect(sides.map(({ name, routes }) => [name, routes.toSorted()])).toEqual([
    ['south side', [1, 3, 4]],
    ['north side', [0, 2]],
  ]);
  // The middle of the southern group is 30 miles south at its widest, which is route 1.
  expect(sides[0]?.typical).toBe(1);
  // A route with one corner lies half as far out on average: 15 miles south and 16 north.
  expect(sides[0]?.toNextNm).toBeCloseTo(31, 0);
});

test('names three choices, and never more', () => {
  const names = sideNames([by(60), by(0), by(-60), by(66), by(-66), by(58), by(2)]);
  expect(names).toEqual([
    'north side',
    'middle',
    'south side',
    'north side',
    'south side',
    'north side',
    'middle',
  ]);
});

test('counts routes that are close together as one choice', () => {
  // 10 miles apart at the widest is 5 on average, less than 3 percent of 240.
  expect(sideNames([by(0), by(10), by(5)])).toEqual(['same way', 'same way', 'same way']);
  expect(groupBySide([by(0)])[0]?.toNextNm).toBe(Infinity);
});

test('does not take tacks for a side', () => {
  expect(sideNames([tacking(0), by(0)])).toEqual(['same way', 'same way']);
  expect(sideNames([tacking(-30), by(-30), by(30)])).toEqual([
    'south side',
    'south side',
    'north side',
  ]);
});

test('names east and west on a passage to the north, also across the date line', () => {
  const north = (eastDeg: number) => [
    { latDeg: 0, lonDeg: 180 },
    { latDeg: 2, lonDeg: eastDeg < 0 ? 180 + eastDeg : eastDeg - 180 },
    { latDeg: 4, lonDeg: -180 },
  ];
  expect(sideNames([north(0.5), north(-0.5)])).toEqual(['east side', 'west side']);
});

test('works for a course that comes back to its start', () => {
  const outAndBack = (northNm: number) => [...by(northNm), ...by(northNm).toReversed().slice(1)];
  expect(sideNames([outAndBack(40), outAndBack(-40)])).toEqual(['north side', 'south side']);
});

test('does not take a beat at one end of the passage for a side', () => {
  /** 240 miles north, with a beat at 45 degrees on one half of the way. */
  const beatingOn = (isBeat: (step: number) => boolean) => [
    START,
    ...Array.from({ length: 19 }, (_, i) => {
      const tackDeg = i % 2 === 0 ? 0.1 : -0.1;
      return { latDeg: (i + 1) / 5, lonDeg: isBeat(i) ? tackDeg : 0 };
    }),
    { latDeg: 4, lonDeg: 0 },
  ];
  const [early, late] = [beatingOn((i) => i < 10), beatingOn((i) => i >= 10)];
  expect(sideNames([early, late])).toEqual(['same way', 'same way']);
});
