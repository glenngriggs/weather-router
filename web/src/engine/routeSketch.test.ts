import { expect, test } from 'vitest';
import type { EngineRouteAnswer, TrackPoint } from './engine';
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
    apparentWindKn: 12,
    apparentWindAngleDeg: 60,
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

test('keeps both ends of a long track and leaves out the weather', () => {
  const track = Array.from({ length: 1000 }, (_, i) => point(i, i * 60));
  const { line } = sketchOf({ track } as EngineRouteAnswer);
  expect(line.length).toBeLessThanOrEqual(301);
  expect(line[0]).toEqual({ latDeg: 0, lonDeg: 0 });
  expect(line.at(-1)).toEqual({ latDeg: 999 / 60, lonDeg: 0 });
});
