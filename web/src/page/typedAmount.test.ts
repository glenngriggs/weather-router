import { expect, test } from 'vitest';
import { readAmount } from './typedAmount';

test('reads a number with a comma, a point or a unit', () => {
  expect(readAmount('2,5', 'kn')).toBe(2.5);
  expect(readAmount(' 18 kn', 'kn')).toBe(18);
  expect(readAmount('18.5 knots', 'kn')).toBe(18.5);
  expect(readAmount('.5', 'kn')).toBe(0.5);
});

test('gives waves in meters, and believes the unit that was typed', () => {
  expect(readAmount('6', 'ft')).toBeCloseTo(1.829, 3);
  expect(readAmount('2 m', 'ft')).toBe(2);
  expect(readAmount('6ft', 'm')).toBeCloseTo(1.829, 3);
  expect(readAmount('1,8', 'm')).toBe(1.8);
});

test.each([
  ['abc', 'kn'],
  ['18-20', 'kn'],
  ['1 800', 'kn'],
  ['1,000', 'kn'],
  ['12,500 ft', 'ft'],
  ['10 m/s', 'kn'],
  ['2 m', 'kn'],
  ['18 kn', 'ft'],
  ['0', 'kn'],
  ['-5', 'kn'],
] as const)('says so if %j cannot be a limit in %s', (typed, unit) => {
  expect(() => readAmount(typed, unit)).toThrow(
    `"${typed}" is not used. Type a number above zero, such as 18 or 2.5.`,
  );
});
