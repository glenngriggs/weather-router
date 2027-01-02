import { expect, test } from 'vitest';
import { BOATS } from './boats';
import { BOAT_SHAPES, drawBoat, type BoatShape } from './boatShapes';

interface Value {
  chosen: number;
}
const SPECS = import.meta.glob<{ specs: Record<string, Value> }>('../../../boats/specs/*.json', {
  eager: true,
  import: 'default',
});

/** All x and y of a path that has only the commands M, C and L. */
function pointsOf(path: string): [number, number][] {
  return [...path.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) => [Number(x), Number(y)]);
}

test('has every boat of the page, with the lengths of its specs', () => {
  expect(Object.keys(BOAT_SHAPES).sort()).toEqual(BOATS.map(({ id }) => id).sort());
  for (const [id, shape] of Object.entries(BOAT_SHAPES)) {
    const specs = SPECS[`../../../boats/specs/${id}.json`]?.specs;
    expect([id, shape]).toEqual([
      id,
      {
        lengthM: specs?.loa_m?.chosen,
        beamM: specs?.beam_overall_m?.chosen,
        floats: specs?.float_length_m
          ? {
              lengthM: specs.float_length_m.chosen,
              spacingM: specs.float_centerline_spacing_m?.chosen,
            }
          : null,
      },
    ]);
  }
});

test('draws one hull as long and as wide as it is, with the bow up', () => {
  const sloop: BoatShape = { lengthM: 10, beamM: 4, floats: null };
  const points = pointsOf(drawBoat(sloop, 20));
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  expect([Math.min(...xs), Math.max(...xs)]).toEqual([-4, 4]);
  expect([Math.min(...ys), Math.max(...ys)]).toEqual([-10, 10]);
  expect(points.filter(([, y]) => y === -10).every(([x]) => x === 0)).toBe(true);
  expect(points.filter(([, y]) => y === 10).every(([x]) => x !== 0)).toBe(true);
});

test('draws three hulls and two beams for a trimaran, as wide as the boat', () => {
  const path = drawBoat({ lengthM: 10, beamM: 7, floats: { lengthM: 9, spacingM: 6 } }, 20);
  expect(path.match(/M/g)).toHaveLength(5);
  expect(Math.max(...pointsOf(path).map(([x]) => x))).toBeCloseTo(7, 1);
});
