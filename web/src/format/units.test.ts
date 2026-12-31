import { expect, test } from 'vitest';
import {
  METERS_PER_FOOT,
  formatDepth,
  formatDistance,
  formatSpeed,
  formatWaves,
  formatWind,
} from './units';

test('shows wind in whole knots, and boat speed and current in tenths', () => {
  expect(formatWind(20.5)).toBe('21 kn');
  expect(formatWind(20.4)).toBe('20 kn');
  expect(formatSpeed(8.94)).toBe('8.9 kn');
  expect(formatSpeed(9)).toBe('9.0 kn');
});

test('shows tenths of a mile only below 10 miles', () => {
  expect(formatDistance(4.23)).toBe('4.2 nm');
  expect(formatDistance(9.94)).toBe('9.9 nm');
  expect(formatDistance(9.96)).toBe('10 nm');
  expect(formatDistance(301.6)).toBe('302 nm');
});

test('rounds waves to the nearest tenth', () => {
  expect(formatWaves(1.98, 'ft')).toBe('6.5 ft');
  expect(formatWaves(1.83, 'ft')).toBe('6.0 ft');
  expect(formatWaves(1.86, 'm')).toBe('1.9 m');
});

test('never shows more water than there is', () => {
  expect(formatDepth(2.1, 'ft')).toBe('6 ft');
  expect(formatDepth(2.19, 'm')).toBe('2.1 m');
});

test('gives back every whole foot and tenth of a meter', () => {
  for (let whole = 0; whole <= 600; whole++) {
    expect(formatDepth(whole * METERS_PER_FOOT, 'ft')).toBe(`${whole} ft`);
    expect(formatDepth(whole / 10, 'm')).toBe(`${(whole / 10).toFixed(1)} m`);
  }
});
