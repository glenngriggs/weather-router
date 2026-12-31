import { expect, test } from 'vitest';
import { barbName, barbParts } from './barbs';

test.each([
  [0, 0, 0, 0],
  [5, 0, 0, 1],
  [25, 0, 2, 1],
  [65, 1, 1, 1],
  [100, 2, 0, 0],
])('%i kn', (knots, flags, long, short) => {
  expect(barbParts(knots)).toEqual({ flags, long, short });
});

test('rounds to 5 kn and turns the barb around south of the equator', () => {
  expect(barbName(12.4, 42, 'day')).toBe('barb 10 north day');
  expect(barbName(12.6, -42, 'night')).toBe('barb 15 south night');
});
