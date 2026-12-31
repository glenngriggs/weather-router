import { expect, test } from 'vitest';
import { areaAround, lengthNm } from './passageArea';

test('a short passage gets 60 miles of room on every side', () => {
  const area = areaAround([
    { latDeg: 0, lonDeg: 10 },
    { latDeg: 0.5, lonDeg: 9 },
  ]);
  expect(area.southDeg).toBeCloseTo(-1);
  expect(area.northDeg).toBeCloseTo(1.5);
  expect(area.westDeg).toBeCloseTo(8, 2);
  expect(area.eastDeg).toBeCloseTo(11, 2);
});

test('a passage across the date line goes the short way', () => {
  const area = areaAround([
    { latDeg: 0, lonDeg: 179 },
    { latDeg: 0, lonDeg: -179 },
  ]);
  expect(area.westDeg).toBeCloseTo(178, 2);
  expect(area.eastDeg).toBeCloseTo(-178, 2);
});

test('the way around land is inside the area', () => {
  const [chicago, mackinac, portHuron] = [
    { latDeg: 41.9, lonDeg: -87.5 },
    { latDeg: 45.8, lonDeg: -84.7 },
    { latDeg: 43.2, lonDeg: -82.4 },
  ];
  expect(areaAround([chicago, mackinac, portHuron]).northDeg).toBeGreaterThan(46.8);
  expect(lengthNm([chicago, mackinac, portHuron])).toBeGreaterThan(400);
});

test('a course back to its start gets room by its longest leg', () => {
  const [start, mark] = [
    { latDeg: 0, lonDeg: 0 },
    { latDeg: 10, lonDeg: 0 },
  ];
  // 30 percent of 600 miles is 3 degrees.
  expect(areaAround([start, mark, start], [start, mark, start]).northDeg).toBeCloseTo(13);
});
