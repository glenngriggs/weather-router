import { expect, test } from 'vitest';
import { sailLegs, trackPoint } from './testTrack';
import {
  formatWindAngle,
  nearestTrackPoint,
  pointAt,
  strongestWind,
  windAngleDeg,
} from './trackPoints';

test('finds the boat between two points of the track, and stays at both ends', () => {
  const track = [
    trackPoint({ latDeg: 1, lonDeg: 179.9, timeUnixS: 100, windKn: 5 }),
    trackPoint({ latDeg: 2, lonDeg: -179.9, timeUnixS: 200, windKn: 10 }),
    trackPoint({ latDeg: 4, lonDeg: -179.9, timeUnixS: 300, windKn: 15 }),
  ];
  const quarter = pointAt(track, 125);
  expect(quarter.latDeg).toBeCloseTo(1.25);
  expect(quarter.lonDeg).toBeCloseTo(179.95);
  expect(quarter).toMatchObject({ timeUnixS: 125, windKn: 5 });
  expect(pointAt(track, 260)).toMatchObject({ windKn: 15 });
  expect(pointAt(track, 260).latDeg).toBeCloseTo(3.2);
  expect(pointAt(track, 200).latDeg).toBeCloseTo(2);
  expect(pointAt(track, 0)).toBe(track[0]);
  expect(pointAt(track, 999)).toBe(track[2]);
});

test('names the side the wind comes over', () => {
  expect(formatWindAngle(windAngleDeg({ windFromDeg: 220, headingDeg: 356 }))).toBe('136 port');
  expect(formatWindAngle(windAngleDeg({ windFromDeg: 40, headingDeg: 350 }))).toBe('50 stbd');
  expect(formatWindAngle(windAngleDeg({ windFromDeg: 180.3, headingDeg: 0 }))).toBe('180');
  // The simulator may write 58 degrees as -302.
  expect(formatWindAngle(windAngleDeg({ windFromDeg: 10, headingDeg: -302 }))).toBe('48 port');
});

test('finds the strongest wind and the point next to the pointer', () => {
  const track = sailLegs([
    { headingDeg: 90, minutes: 60 },
    { headingDeg: 90, minutes: 10, windKn: 21 },
    { headingDeg: 90, minutes: 60, windKn: 20 },
  ]);
  expect(strongestWind(track).timeUnixS).toBe(3600);
  expect(nearestTrackPoint(track, { latDeg: 0.2, lonDeg: 5 / 60 }).timeUnixS).toBe(1800);
});
