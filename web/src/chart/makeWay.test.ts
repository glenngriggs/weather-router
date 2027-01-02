import { expect, test } from 'vitest';
import { fitsOnLeft, makeWay } from './makeWay';

test('stays where it is while the boat is somewhere else', () => {
  expect(makeWay({ eastPx: 50, downPx: 24 }, 100, false)).toBe(0);
  expect(makeWay({ eastPx: -20, downPx: 0 }, 100, false)).toBe(0);
  expect(makeWay({ eastPx: 200, downPx: 0 }, 100, false)).toBe(0);
  expect(makeWay({ eastPx: 50, downPx: 0 }, 100, true)).toBe(0);
});

test('moves up or down, away from the boat and no further than it has to', () => {
  expect(makeWay({ eastPx: 0, downPx: 0 }, 100, false)).toBe(-24);
  expect(makeWay({ eastPx: 50, downPx: 20 }, 100, false)).toBe(-4);
  expect(makeWay({ eastPx: 50, downPx: -20 }, 100, false)).toBe(4);
  expect(makeWay({ eastPx: -50, downPx: -20 }, 100, true)).toBe(4);
});

test('goes to the other side only if the words would be cut off here and not there', () => {
  expect(fitsOnLeft({ fromLeftPx: 270, chartPx: 390 }, 120, false)).toBe(true);
  expect(fitsOnLeft({ fromLeftPx: 100, chartPx: 390 }, 120, true)).toBe(false);
  expect(fitsOnLeft({ fromLeftPx: 195, chartPx: 390 }, 120, false)).toBe(false);
  expect(fitsOnLeft({ fromLeftPx: 195, chartPx: 390 }, 120, true)).toBe(true);
  // No side has room.
  expect(fitsOnLeft({ fromLeftPx: 60, chartPx: 120 }, 120, false)).toBe(false);
});
