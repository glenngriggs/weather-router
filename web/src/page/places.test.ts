import { beforeEach, expect, test, vi } from 'vitest';
import { NOTHING_FOUND, findPlaces } from '../places/findPlaces';
import { isSameWater, nearestWater } from '../places/nearestWater';
import { describeMoves, moveToWater, placeAt, readPlace } from './places';

vi.mock('../places/findPlaces', async (load) => ({
  ...(await load<typeof import('../places/findPlaces')>()),
  findPlaces: vi.fn(),
}));
vi.mock('../places/nearestWater');

const CHICAGO = {
  latDeg: 41.89,
  lonDeg: -87.6,
  zone: 'America/Chicago',
  label: 'Chicago, Illinois',
};

beforeEach(() => {
  vi.mocked(findPlaces).mockResolvedValue([{ ...CHICAGO, name: 'Chicago' }]);
});

test('reads a name or a position', async () => {
  expect(await readPlace('chic')).toMatchObject(CHICAGO);
  expect(await readPlace('41 53.4 N 87 35.1 W')).toMatchObject({
    label: '41 53.4 N 87 35.1 W',
    zone: 'America/Chicago',
  });
  expect(findPlaces).toHaveBeenCalledTimes(1);
});

test('says what to do about a name that nobody knows', async () => {
  vi.mocked(findPlaces).mockResolvedValue([]);
  await expect(readPlace('Atlantis')).rejects.toThrow(NOTHING_FOUND);
});

test('moves a place on land to the water and says how far', async () => {
  vi.mocked(nearestWater).mockResolvedValue({ latDeg: 41.9, lonDeg: -87.58, movedNm: 0.64 });
  const { place, movedNm } = await moveToWater(CHICAGO, 'off');
  expect(place).toEqual({ ...CHICAGO, latDeg: 41.9, lonDeg: -87.58 });
  expect(movedNm).toBe(0.64);
});

test('says nothing about a place on the water, and refuses one far inland', async () => {
  vi.mocked(nearestWater).mockResolvedValue({ latDeg: 0, lonDeg: 0, movedNm: 0 });
  expect((await moveToWater(placeAt({ latDeg: 0, lonDeg: 0 }), 'off')).movedNm).toBe(0);
  vi.mocked(nearestWater).mockResolvedValue(null);
  await expect(moveToWater(CHICAGO, 'off')).rejects.toThrow('no water within 4 miles of Chicago');
});

test('offers what helps if a harbor is too shallow', async () => {
  vi.mocked(nearestWater).mockResolvedValue(null);
  await expect(moveToWater(CHICAGO, '12ft')).rejects.toThrow(
    'no open water of 12 ft or more within 4 miles of Chicago, Illinois. Click on deeper water, or set the depth to 6 ft or off in the settings.',
  );
  await expect(moveToWater(CHICAGO, '6ft')).rejects.toThrow('or switch the depth off');
});

test('never moves a start to the other side of a cape because it is deeper there', async () => {
  vi.mocked(nearestWater).mockResolvedValue({ latDeg: 41.9, lonDeg: -87.58, movedNm: 2.6 });
  vi.mocked(isSameWater).mockResolvedValueOnce(false);
  await expect(moveToWater(CHICAGO, '12ft')).rejects.toThrow('on the other side of the land');
  vi.mocked(isSameWater).mockResolvedValueOnce(true);
  expect((await moveToWater(CHICAGO, '12ft')).movedNm).toBe(2.6);
});

test('says in one short sentence which places were moved', () => {
  const [newport, blockIsland] = ['Newport, Rhode Island', 'Block Island, Rhode Island'].map(
    (label) => ({ ...CHICAGO, label }),
  );
  if (!newport || !blockIsland) throw new Error('There are two places.');
  const moved = { place: newport, movedNm: 0.52, leastDepth: 'off' as const };
  expect(describeMoves([moved, { place: blockIsland, movedNm: 0.7, leastDepth: 'off' }])).toBe(
    'Newport moved 0.5 nm to open water, Block Island 0.7 nm.',
  );
  expect(describeMoves([{ place: blockIsland, movedNm: 0, leastDepth: 'off' }, moved])).toBe(
    'Newport moved 0.5 nm to open water.',
  );
  // Where there is no chart, nobody knows how deep it is.
  expect(describeMoves([{ ...moved, leastDepth: '6ft' }])).toBe(
    'Newport moved 0.5 nm to open water, 6 ft or deeper where there is a chart.',
  );
  expect(describeMoves([{ place: null, movedNm: 0, leastDepth: 'off' }])).toBe('');
});
