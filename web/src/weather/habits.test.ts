import { describe, expect, it, test } from 'vitest';
import { distanceNm, toRadians, type Position } from '../position';
import { nearestPoint, placeOfNode } from './cropping';
import { HABITS, correctHabits, habitAt } from './habits';
import { HRRR } from './openMeteoModels';
import example from './testFiles/habits.json';
import type { CroppedGrid, LambertGrid } from './windFile';

const GRID = HRRR.grid as LambertGrid;
const MISSING = -32768;
const MILWAUKEE = { latDeg: 43, lonDeg: -87.2 };
const MONTEREY = { latDeg: 36.5, lonDeg: -122.5 };

const halves = (values: number[]) => {
  const middle = values.length / 2;
  return [values.slice(0, middle), values.slice(middle)].map((half) => new Int16Array(half)) as [
    Int16Array<ArrayBuffer>,
    Int16Array<ArrayBuffer>,
  ];
};

test('takes only what was tested from the learned corrections', () => {
  expect(HABITS.map(({ region, ...habit }) => ({ name: region.name, ...habit }))).toEqual([
    { name: 'Great Lakes', turnDeg: -8.4, speedFactor: 1 },
    { name: 'West Coast', turnDeg: 0, speedFactor: 0.936 },
  ]);
});

describe('correctHabits', () => {
  it.each(Object.entries(example.examples))('does the same as Python on %s', (_, one) => {
    const [windU, windV] = halves(one.raw);
    correctHabits(windU, windV, { ...GRID, crop: one.crop }, [example.hoursAhead]);
    expect([...windU, ...windV]).toEqual(one.corrected);
  });

  /** A crop over this place, with a wind that changes from point to point and hour to hour. */
  it.each([
    ['the south edge of the Great Lakes', { latDeg: 41, lonDeg: -87 }],
    ['the east edge of the Great Lakes', { latDeg: 44, lonDeg: -75.5 }],
    ['the north edge of the West Coast', { latDeg: 47, lonDeg: -124.8 }],
    ['the south edge of the West Coast', { latDeg: 32, lonDeg: -118 }],
    ['the middle of the lake', MILWAUKEE],
  ])('makes no jump at %s, nor from hour to hour', (_, place) => {
    const size = 40;
    const { row, column } = nodeNear(place);
    const crop = {
      first_row: Math.max(0, row - size / 2),
      first_column: Math.max(0, column - size / 2),
      rows: size,
      columns: size,
    };
    const grid: CroppedGrid = { ...GRID, crop };
    const hours = Array.from({ length: 49 }, (_, hour) => hour);
    const cells = size * size;
    const raw = [0, 1].map((part) =>
      Int16Array.from({ length: cells * hours.length }, (_, i) =>
        Math.round(900 + 500 * Math.sin(i / 7 + part) * Math.cos(i / (3 * cells))),
      ),
    ) as [Int16Array<ArrayBuffer>, Int16Array<ArrayBuffer>];
    const [u, v] = raw.map((part) => part.slice()) as typeof raw;
    correctHabits(u, v, grid, hours);

    const step = (wind: typeof raw, a: number, b: number) =>
      Math.hypot(...wind.map((part) => (part[a] ?? 0) - (part[b] ?? 0)));
    /** No habit changes the wind by more than this share of it: 2 sin(8.4 / 2 degrees). */
    const most = 2 * Math.sin(toRadians(8.4 / 2));
    const strongest = Math.hypot(1400, 1400);
    const roundingUnits = 2;
    const nodeNm = distanceNm(placeOfNode(GRID, 500, 900), placeOfNode(GRID, 500, 901)) * 1.05;
    let worst = -Infinity;
    for (let i = 0; i < u.length; i++) {
      const isLastColumn = (i + 1) % size === 0;
      const neighbors = [
        ...(isLastColumn ? [] : [{ at: i + 1, fade: nodeNm / 30 }]),
        ...(i % cells >= cells - size ? [] : [{ at: i + size, fade: nodeNm / 30 }]),
        ...(i + cells >= u.length ? [] : [{ at: i + cells, fade: 1 / 6 }]),
      ];
      for (const { at, fade } of neighbors) {
        const allowed = step(raw, i, at) + most * strongest * fade + roundingUnits;
        worst = Math.max(worst, step([u, v], i, at) - allowed);
      }
    }
    expect(worst).toBeLessThanOrEqual(0);
    // Somewhere in it the wind was changed, or this would say nothing.
    expect(u).not.toEqual(raw[0]);
  });

  it('leaves the wind alone at hour 0 and where nothing was tested', () => {
    const seattle = nodeNear({ latDeg: 47.8, lonDeg: -122.5 });
    for (const [node, hour] of [
      [nodeNear(MILWAUKEE), 0],
      [seattle, 24],
    ] as const) {
      const [u, v] = [new Int16Array(4).fill(700), new Int16Array(4).fill(-300)];
      const crop = { first_row: node.row, first_column: node.column, rows: 2, columns: 2 };
      correctHabits(u, v, { ...GRID, crop }, [hour]);
      expect([...u, ...v]).toEqual([700, 700, 700, 700, -300, -300, -300, -300]);
    }
  });

  it('keeps a missing wind missing', () => {
    const node = nodeNear(MILWAUKEE);
    const [u, v] = [new Int16Array(4).fill(MISSING), new Int16Array(4).fill(MISSING)];
    const crop = { first_row: node.row, first_column: node.column, rows: 2, columns: 2 };
    correctHabits(u, v, { ...GRID, crop }, [24]);
    expect([...u, ...v]).toEqual(Array(8).fill(MISSING));
  });
});

describe('habitAt', () => {
  it('grows over the first 6 hours and over 30 miles from the edge', () => {
    expect(habitAt(MILWAUKEE, 0)).toBeNull();
    expect(habitAt(MILWAUKEE, 3)?.turnDeg).toBeCloseTo(-4.2);
    expect(habitAt(MILWAUKEE, 48)?.turnDeg).toBeCloseTo(-8.4);
    expect(habitAt({ latDeg: 41.25, lonDeg: -87 }, 24)?.turnDeg).toBeCloseTo(-4.2);
    expect(habitAt({ latDeg: 41, lonDeg: -87 }, 24)).toBeNull();
  });

  it('never turns the wind of the West Coast', () => {
    expect(habitAt(MONTEREY, 24)).toMatchObject({ turnDeg: 0, speedFactor: 0.936 });
  });

  it.each([
    ['Salish Sea', { latDeg: 48.3, lonDeg: -123 }],
    ['Gulf', { latDeg: 27, lonDeg: -86 }],
    ['East Coast', { latDeg: 41.2, lonDeg: -71 }],
  ])('has nothing for the %s', (_, place) => {
    expect(habitAt(place, 24)).toBeNull();
  });
});

function nodeNear(place: Position) {
  const node = nearestPoint(GRID, place);
  if (!node) throw new Error('This place is outside of HRRR.');
  return node;
}
