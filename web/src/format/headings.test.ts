import { expect, test } from 'vitest';
import { formatHeading } from './headings';

const JULY_2026 = Date.UTC(2026, 6, 11) / 1000;
/** The compass points about 14 degrees west of true north here. */
const NEWPORT = { latDeg: 41.49, lonDeg: -71.33 };
/** And about 15 degrees east of it here. */
const SEATTLE = { latDeg: 47.6, lonDeg: -122.4 };

test('always shows three digits', () => {
  expect(formatHeading(83.2, 'true', NEWPORT, JULY_2026)).toBe('083 T');
  expect(formatHeading(7, 'true', NEWPORT, JULY_2026)).toBe('007 T');
});

test('shows north as 000 and never as 360', () => {
  for (const northDeg of [0, 0.4, 359.5, 360, -0.4]) {
    expect(formatHeading(northDeg, 'true', NEWPORT, JULY_2026)).toBe('000 T');
  }
  expect(formatHeading(359.4, 'true', NEWPORT, JULY_2026)).toBe('359 T');
});

test('adds a western variation and takes off an eastern one', () => {
  expect(formatHeading(83, 'magnetic', NEWPORT, JULY_2026)).toBe('097 M');
  expect(formatHeading(83, 'magnetic', SEATTLE, JULY_2026)).toBe('068 M');
});

test('goes around past north', () => {
  expect(formatHeading(350, 'magnetic', NEWPORT, JULY_2026)).toBe('004 M');
  expect(formatHeading(5, 'magnetic', SEATTLE, JULY_2026)).toBe('350 M');
});
