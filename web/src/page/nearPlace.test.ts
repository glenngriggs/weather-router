import { expect, test } from 'vitest';
import { describeNear } from './nearPlace';

const PLACES = [
  { name: 'Ludington', latDeg: 43.955, lonDeg: -86.453, importance: 14 },
  { name: 'Big Sable Point', latDeg: 44.058, lonDeg: -86.514, importance: 12 },
];

test('names the place next to it, with miles and direction', () => {
  expect(describeNear(PLACES, { latDeg: 43.955, lonDeg: -86.64 })).toBe('8.1 nm W of Ludington');
  expect(describeNear(PLACES, { latDeg: 44.2, lonDeg: -86.7 })).toBe('12 nm NW of Big Sable Point');
  expect(describeNear(PLACES, { latDeg: 43.95, lonDeg: -86.46 })).toBe('at Ludington');
});

test('gives the position far from any place', () => {
  expect(describeNear(PLACES, { latDeg: 43, lonDeg: -87 })).toBe('43 00.0 N 87 00.0 W');
});
