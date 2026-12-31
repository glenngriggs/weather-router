import { expect, test } from 'vitest';
import { describeSpeed, fastestKn, onPolar, polarCurve } from './polar';

const TABLE = {
  speeds: [
    { wind_kn: 5, angles_deg: [47, 90, 180], speeds_kn: [4, 6, 3] },
    { wind_kn: 10, angles_deg: [40, 90, 180], speeds_kn: [6, 9, 5] },
  ],
};

test('has the bow at the top and the wind on starboard', () => {
  const [x, y] = onPolar(90, 10);
  expect([x, y].map(Math.round)).toEqual([10, -0]);
  expect(onPolar(0, 10)).toEqual([0, -10]);
});

test('starts at the closest angle of the table and ends dead downwind', () => {
  const curve = polarCurve(TABLE, 10, 10);
  expect(curve).toMatch(/^M38\.6,-46\.0L/);
  expect(curve).toContain('L90.0,-0.0L');
  expect(curve).toMatch(/L0\.0,50\.0$/);
});

const GALE = {
  speeds: [
    { wind_kn: 35, angles_deg: [50, 90, 180], speeds_kn: [8, 10, 9], no_sails_deg: [[60, 100]] },
  ],
};

test('leaves a gap in the curve where the boat can carry no sails', () => {
  const curve = polarCurve(GALE, 35, 1);
  expect(curve.match(/M/g)).toHaveLength(2);
  expect(curve).not.toMatch(/[ML]-?0\.0,-?0\.0/);
});

test('says why the table has no speed for an angle', () => {
  expect(describeSpeed(GALE, 35, 40)).toBe('too close');
  expect(describeSpeed(GALE, 35, 75)).toBe('no sails');
  expect(describeSpeed(GALE, 35, 180)).toBe('9.0');
});

test('finds the top speed for the scale of the drawing', () => {
  expect(fastestKn(TABLE, [5])).toBe(6);
  expect(fastestKn(TABLE, [5, 10])).toBe(9);
});
