import { expect, test } from 'vitest';
import { drawWindGraph, type WindPoint } from './windGraph';

const SIZE = { widthPx: 100, heightPx: 50, roomPx: 10 };
const draw = (track: WindPoint[]) => drawWindGraph(track, (unixS) => unixS / 100, SIZE);
const point = (timeUnixS: number, windKn: number, gustKn: number | null = null) => ({
  timeUnixS,
  windKn,
  gustKn,
});

test('draws the wind over the time, with the highest one under the room for its number', () => {
  const graph = draw([point(0, 0), point(50, 20), point(100, 10)]);
  expect(graph.wind).toBe('M0 50L50 10L100 30');
  expect(graph.highest).toEqual({ x: 50, y: 10, knots: 20 });
  expect(graph.grid).toEqual([
    { knots: 10, y: 30 },
    { knots: 20, y: 10 },
  ]);
});

test('leaves a gap where the gusts are not known', () => {
  const known = [point(0, 10, 20), point(20, 10, 20)];
  const graph = draw([...known, point(40, 10), point(60, 10, 20), point(80, 10, 20)]);
  expect(graph.gusts.match(/[ML]\d+/g)).toEqual(['M0', 'L20', 'M60', 'L80']);
  expect(draw([point(0, 10), point(100, 10)]).gusts).toBe('');
});

test('changes the color where the wind crosses a step', () => {
  const { steps } = draw([point(0, 5), point(100, 20)]);
  expect(steps.map(({ knots }) => knots)).toEqual([10, 15]);
  expect(steps[0]?.path).toMatch(/^M33\.3 30L66\.7 20V50H33\.3z$/);
});

test('keeps strong gusts inside', () => {
  const ys = [...draw([point(0, 20, 60), point(100, 20, 60)]).gusts.matchAll(/ ([\d.]+)/g)];
  expect(ys.every(([, y]) => Number(y) >= 0)).toBe(true);
});
