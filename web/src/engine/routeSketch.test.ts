import { expect, test } from 'vitest';
import type { EngineRouteAnswer, TrackPoint } from './engine';
import { distanceToWayNm } from '../geometry';
import { averagesOf, sketchOf } from './routeSketch';

/** A boat that sails north along the equator's end of a meridian, one minute of latitude a time. */
function point(minute: number, timeUnixS: number, more: Partial<TrackPoint> = {}): TrackPoint {
  return {
    latDeg: minute / 60,
    lonDeg: 0,
    timeUnixS,
    headingDeg: 0,
    speedKn: 6,
    isMotoring: false,
    sails: null,
    windKn: 10,
    windFromDeg: 90,
    gustKn: null,
    current: null,
    waves: null,
    ...more,
  };
}

test('averages over time, not over points', () => {
  const track = [
    point(0, 0, { windKn: 20, current: { speedKn: 2, toDeg: 0 } }),
    point(1, 100, { windKn: 10, current: { speedKn: 1, toDeg: 180 } }),
    point(2, 400, { windKn: 99 }),
  ];
  // 100 s with 20 kn and 2 kn of help, then 300 s with 10 kn and 1 kn against the boat.
  expect(averagesOf(track).windKn).toBeCloseTo(12.5);
  expect(averagesOf(track).currentHelpKn).toBeCloseTo(-0.25);
});

test('a current across the course is no help', () => {
  const track = [point(0, 0, { current: { speedKn: 3, toDeg: 90 } }), point(1, 60)];
  expect(averagesOf(track).currentHelpKn).toBeCloseTo(0);
});

test('keeps the ends and the corners of a long track, and leaves out the weather', () => {
  const track = Array.from({ length: 1001 }, (_, i) =>
    point(Math.min(i, 501), i * 60, { lonDeg: Math.max(0, i - 501) / 60 }),
  );
  const { line } = sketchOf({ track } as EngineRouteAnswer);
  expect(line).toEqual([
    { latDeg: 0, lonDeg: 0 },
    { latDeg: 501 / 60, lonDeg: 0 },
    { latDeg: 501 / 60, lonDeg: 499 / 60 },
  ]);
});

test('stays close to a track with many bends, also if it comes back to its start', () => {
  const track = Array.from({ length: 3001 }, (_, i) => {
    const angle = (i / 3000) * 2 * Math.PI;
    return point(50 * Math.sin(angle), i * 60, { lonDeg: (1 - Math.cos(angle)) * (50 / 60) });
  });
  const { line } = sketchOf({ track } as EngineRouteAnswer);
  const furthestNm = Math.max(...track.map((place) => distanceToWayNm(place, line)));
  expect(furthestNm).toBeLessThanOrEqual(0.01);
  expect(line.length).toBeLessThan(300);
});
