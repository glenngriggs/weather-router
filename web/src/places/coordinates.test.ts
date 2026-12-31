import { expect, test } from 'vitest';
import { formatPosition, looksLikePosition, readPosition } from './coordinates';

const CHICAGO = { latDeg: 41.89, lonDeg: -87.585 };

test.each([
  '41.89 -87.585',
  '41.89, -87.585',
  '41.89,-87.585',
  '+41.89 \u221287.585',
  '41.89N 87.585W',
  'N41.89 W87.585',
  '41.89\u00b0 N, 87.585\u00b0 W',
  '87.585 W 41.89 N',
  '41 53.4 N 87 35.1 W',
  '41 53.4n, 087 35.1w',
  'N 41 53.4 W 87 35.1',
  '41-53.4N 087-35.1W',
  '41 53.4 -87 35.1',
  "41\u00b053.4'N 87\u00b035.1'W",
  '41\u00b053.4\u2032N 87\u00b035.1\u2032W',
  '41 53 24 N 87 35 06 W',
  '41\u00b053\'24"N 87\u00b035\'06"W',
  "41\u00ba53'24''N 87\u00ba35'06''W",
  '41\u00b053\u201924\u201d N 87\u00b035\u201906\u201d W',
  'Lat: 41.89 Lon: -87.585',
  "41\u00b053.4'N/087\u00b035.1'W",
  '41.89/-87.585',
  '41:53.4N 87:35.1W',
  '41:53:24N 087:35:06W',
  '41.89 North 87.585 West',
  '41 53.4north, 87 35.1west',
  '(41.89, -87.585)',
  '[41 53.4 N 87 35.1 W]',
])('reads %s', (text) => {
  expect(looksLikePosition(text)).toBe(true);
  const { latDeg, lonDeg } = readPosition(text);
  expect(latDeg).toBeCloseTo(CHICAGO.latDeg, 9);
  expect(lonDeg).toBeCloseTo(CHICAGO.lonDeg, 9);
});

test('reads the other halves of the earth', () => {
  expect(readPosition('33 30 S 151 15 E')).toEqual({ latDeg: -33.5, lonDeg: 151.25 });
  expect(readPosition('-33.5 +151.25')).toEqual({ latDeg: -33.5, lonDeg: 151.25 });
});

test.each([
  ['41.89 87.585', 'could be east or west'],
  ['41 53.4 87 35.1', 'could be east or west'],
  ['41 53 24 35', 'could mean two things'],
  ['N 41 53 24 35 W', 'could mean two things'],
  ['41,89 -87,585', 'comma'],
  ['41 53,4 N 87 35,1 W', 'comma'],
  ['41,89/-87,585', 'comma'],
  ['28 7 N 15 25 O', 'west in some languages and east in others'],
  ['41.89 87.585 W', 'does not have one latitude and one longitude'],
  ['41.89 N 87.585 N', 'does not have one latitude and one longitude'],
  ['41.89 N -87.585 W', 'a letter and a sign'],
])('asks about %s, which could mean two things', (text, message) => {
  expect(() => readPosition(text)).toThrow(message);
});

test.each([
  ['41.89', 'is not a position'],
  ['41.89 N', 'is not a position'],
  ['41.5 53.4 N 87 35.1 W', 'is not a position'],
  ["41' 53\u00b0 N 87 35 W", 'is not a position'],
  ['41, 53, 87', 'is not a position'],
  ['Pier 39', 'is not a position'],
  ['', 'is not a position'],
  ['41 63.4 N 87 35.1 W', '63.4 is too much for minutes'],
  ['41 53 60 N 87 35 6 W', '60 is too much for minutes or seconds'],
  ['-87.585 -41.89 1', 'is not a position'],
  ['120.5 -87.585', '120.5 is too much for a latitude'],
  ['4153.4N 08735.1W', '4153.4 is too much for a latitude'],
  ['41.89 -187.585', '187.585 is too much for a longitude'],
])('says what is wrong with %s', (text, message) => {
  expect(() => readPosition(text)).toThrow(message);
});

test('does not take names for positions', () => {
  for (const name of ['Newport', 'Pier 39', 'Sweden', 'Northeast 5', 'Western 12', '']) {
    expect(looksLikePosition(name)).toBe(false);
  }
});

test('writes degrees and minutes', () => {
  expect(formatPosition(CHICAGO)).toBe('41 53.4 N 87 35.1 W');
  expect(formatPosition({ latDeg: -33.0166, lonDeg: 151.25 })).toBe('33 01.0 S 151 15.0 E');
  expect(formatPosition({ latDeg: 41.9999, lonDeg: -0.001 })).toBe('42 00.0 N 0 00.1 W');
});

test('reads back what it writes', () => {
  for (let i = 0; i < 500; i++) {
    const place = { latDeg: -90 + i * 0.36, lonDeg: -180 + i * 0.72 };
    const { latDeg, lonDeg } = readPosition(formatPosition(place));
    expect(Math.abs(latDeg - place.latDeg)).toBeLessThan(0.05 / 60 + 1e-9);
    expect(Math.abs(lonDeg - place.lonDeg)).toBeLessThan(0.05 / 60 + 1e-9);
  }
});
