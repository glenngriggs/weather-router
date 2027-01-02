import { beforeEach, describe, expect, it, test, vi } from 'vitest';
import type { LeastDepth } from '../land/landFolder';
import { NOTHING_FOUND, findPlaces } from '../places/findPlaces';
import {
  isOnLand,
  isSameWater,
  nearestWater,
  waterThatLeadsFar,
  type Water,
} from '../places/nearestWater';
import { distanceNm } from '../position';
import { describeMoves, moveToFarWater, moveToWater, readPlace } from './places';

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

const waterAt = (latDeg: number, lonDeg: number) => ({
  latDeg,
  lonDeg,
  movedNm: distanceNm(CHICAGO, { latDeg, lonDeg }),
});

beforeEach(() => {
  vi.mocked(nearestWater).mockReset();
  vi.mocked(findPlaces).mockResolvedValue([{ ...CHICAGO, name: 'Chicago' }]);
  vi.mocked(nearestWater).mockResolvedValue({ ...CHICAGO, movedNm: 0 });
  vi.mocked(isOnLand).mockResolvedValue(true);
  vi.mocked(isSameWater).mockResolvedValue(true);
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

test('moves a place on land to the nearest water and says how far', async () => {
  vi.mocked(nearestWater).mockResolvedValue(waterAt(41.9, -87.6));
  const { place, movedNm } = await moveToWater(CHICAGO, 'off');
  expect(place).toEqual({ ...CHICAGO, latDeg: 41.9 });
  expect(movedNm).toBeCloseTo(0.6, 5);
});

test('says nothing about a place on the water, and refuses one far inland', async () => {
  expect((await moveToWater(CHICAGO, 'off')).movedNm).toBe(0);
  vi.mocked(nearestWater).mockResolvedValue(null);
  await expect(moveToWater(CHICAGO, 'off')).rejects.toThrow('no water within 4 miles of Chicago');
});

/** A boat that is there, where a name only stands for a town. */
const BOAT = { ...CHICAGO, label: '41 53.4 N 87 36.0 W' };

test('takes no boat out of a lagoon without a way out, whatever the depth', async () => {
  vi.mocked(isOnLand).mockResolvedValue(false);
  vi.mocked(nearestWater).mockResolvedValue(waterAt(41.9, -87.6));
  for (const depth of ['off', '3ft', '6ft', '12ft'] as const) {
    await expect(moveToWater(BOAT, depth)).rejects.toThrow(
      'The map shows no way out of the water at 41 53.4 N 87 36.0 W, and the nearest open water is 0.6 nm away over land. Click on the chart where the boat is.',
    );
  }
});

test('takes a boat or a name out of a closed marina next to the water, but warns of it', async () => {
  vi.mocked(isOnLand).mockResolvedValue(false);
  vi.mocked(nearestWater).mockResolvedValue(waterAt(41.898, -87.6));
  const { place, movedNm } = await moveToWater(BOAT, 'off');
  expect(movedNm).toBeCloseTo(0.48, 5);
  expect(place.warning).toBe(
    '41 53.4 N 87 36.0 W moved 0.5 nm to the nearest open water, on the other side of the land. The way there from the harbor is not in the route.',
  );
  expect((await moveToWater(CHICAGO, '6ft')).place.warning).toContain('Chicago moved 0.5 nm');
  vi.mocked(waterThatLeadsFar).mockResolvedValue(waterAt(41.9, -87.6));
  const far = await moveToFarWater(BOAT, place, '6ft');
  expect(far?.place.warning).toContain('on the other side of the land');
  // From a dock there is no way over water to look for.
  vi.mocked(isOnLand).mockResolvedValue(true);
  expect((await moveToWater(BOAT, 'off')).place.warning).toBeUndefined();
});

test('never refuses a name for land in between, but warns of it', async () => {
  vi.mocked(isOnLand).mockResolvedValue(false);
  vi.mocked(nearestWater).mockResolvedValue(waterAt(41.9, -87.6));
  const warningAt = async (depth: LeastDepth) => (await moveToWater(CHICAGO, depth)).place.warning;
  expect(await warningAt('off')).toBe(
    'Chicago moved 0.6 nm to the nearest open water, on the other side of the land. The way there from the harbor is not in the route.',
  );
  expect(await warningAt('6ft')).toContain(
    'moved 0.6 nm to the nearest open water of 6 ft or more',
  );
  vi.mocked(isOnLand).mockResolvedValue(true);
  expect(await warningAt('6ft')).toBeUndefined();
});

/** First the water next to the place, and then the nearest that is deep enough for each depth. */
function serveWater(...waters: (Water | null)[]): void {
  for (const water of waters) vi.mocked(nearestWater).mockResolvedValueOnce(water);
}

test('offers what helps if a harbor is too shallow', async () => {
  const own = waterAt(41.9, -87.6);
  serveWater(own, null, null, own, null, null, own, null, null);
  await expect(moveToWater(CHICAGO, '12ft')).rejects.toThrow(
    'no open water of 12 ft or more within 4 miles of Chicago, Illinois. Click on deeper water, or set the depth to 6 ft, 3 ft or off in the settings.',
  );
  await expect(moveToWater(CHICAGO, '6ft')).rejects.toThrow('or set the depth to 3 ft or off');
  await expect(moveToWater(CHICAGO, '3ft')).rejects.toThrow('or switch the depth off');
});

test('never moves a start to the other side of a cape because it is deeper there', async () => {
  const [own, deep] = [waterAt(41.9, -87.6), waterAt(41.92, -87.6)];
  serveWater(own, deep, own, deep);
  const { place, movedNm } = await moveToWater(CHICAGO, '12ft');
  expect(place.latDeg).toBe(41.92);
  // From the place, and not from the water next to it.
  expect(movedNm).toBeCloseTo(1.8, 5);
  expect(nearestWater).toHaveBeenLastCalledWith(own, expect.anything());
  expect(isSameWater).toHaveBeenLastCalledWith(own, deep, expect.anything());
});

test('takes a name to water across the land if there is no other, and a position never', async () => {
  const [own, across, nearest] = [41.9, 41.92, 41.91].map((latDeg) => waterAt(latDeg, -87.6));
  if (!own || !across || !nearest) throw new Error('There are three places.');
  vi.mocked(isSameWater).mockResolvedValue(false);
  serveWater(own, across, nearest);
  const { place, movedNm } = await moveToWater(CHICAGO, '12ft');
  expect(nearestWater).toHaveBeenLastCalledWith(CHICAGO, expect.anything());
  expect(movedNm).toBeCloseTo(1.2, 5);
  expect(place).toEqual({
    ...CHICAGO,
    latDeg: 41.91,
    warning:
      'Chicago moved 1.2 nm to the nearest open water of 12 ft or more, on the other side of the land. The way there from the harbor is not in the route.',
  });
  serveWater(own, across, nearest);
  await expect(moveToWater(BOAT, '12ft')).rejects.toThrow(
    'The nearest open water of 12 ft or more is on the other side of the land from 41 53.4 N 87 36.0 W, or a long way around it. Click on deeper water, or set',
  );
  // The water nearest to the place can be on this side if the water nearest to its harbor is not.
  vi.mocked(isSameWater).mockImplementation((_, water) => Promise.resolve(water === nearest));
  serveWater(own, across, nearest);
  expect((await moveToWater(BOAT, '12ft')).place).toEqual({ ...BOAT, latDeg: 41.91 });
});

test('takes deeper water if the nearest is on the other side, but only close by', async () => {
  const [own, beyond] = [waterAt(41.9, -87.6), waterAt(41.9, -87.59)];
  const [here, far] = [waterAt(41.907, -87.6), waterAt(41.92, -87.6)];
  vi.mocked(isSameWater).mockImplementation((_, water) => Promise.resolve(water !== beyond));
  serveWater(own, beyond, here);
  const { place, movedNm } = await moveToWater(BOAT, '3ft');
  expect(movedNm).toBeCloseTo(1.02, 5);
  expect(place.warning).toBeUndefined();
  serveWater(own, beyond, far, beyond);
  await expect(moveToWater(BOAT, '3ft')).rejects.toThrow('on the other side of the land');
  // There is nothing deeper than 12 feet to look at.
  serveWater(own, beyond, beyond);
  await expect(moveToWater(BOAT, '12ft')).rejects.toThrow('on the other side of the land');
});

describe('the second choice of water, for an end without a way to the other', () => {
  const [own, near, far] = [waterAt(41.891, -87.6), waterAt(41.9, -87.6), waterAt(41.92, -87.6)];

  beforeEach(() => {
    vi.mocked(nearestWater).mockResolvedValue(own);
    vi.mocked(waterThatLeadsFar).mockReset().mockResolvedValue(far);
  });

  it('is water that leads far on the same side', async () => {
    const found = await moveToFarWater(BOAT, near, '6ft');
    expect(found?.place).toEqual({ ...BOAT, latDeg: 41.92 });
    expect(found?.movedNm).toBeCloseTo(1.8, 5);
  });

  it('is across the land only for a name, and with a warning', async () => {
    vi.mocked(isSameWater).mockResolvedValue(false);
    expect((await moveToFarWater(CHICAGO, near, '6ft'))?.place.warning).toBe(
      'Chicago moved 1.8 nm to the nearest open water of 6 ft or more, on the other side of the land. The way there from the harbor is not in the route.',
    );
    await expect(moveToFarWater(BOAT, near, '6ft')).rejects.toThrow(
      'The nearest open water of 6 ft or more is on the other side of the land from 41 53.4 N 87 36.0 W, or a long way around it. Click on deeper water, or set',
    );
    await expect(moveToFarWater(BOAT, near, 'off')).rejects.toThrow(
      'or a long way around it. Click on the chart where the boat is.',
    );
  });

  it('is none if the end is there already, or if no water leads far', async () => {
    expect(await moveToFarWater(CHICAGO, far, '6ft')).toBeNull();
    vi.mocked(waterThatLeadsFar).mockResolvedValue(null);
    expect(await moveToFarWater(CHICAGO, near, '6ft')).toBeNull();
  });
});

test('says in one short sentence which places were moved', () => {
  const [newport, blockIsland] = ['Newport, Rhode Island', 'Block Island, Rhode Island'].map(
    (label) => ({ ...CHICAGO, label }),
  );
  if (!newport || !blockIsland) throw new Error('There are two places.');
  const moved = { place: newport, movedNm: 0.52, leastDepth: 'off' as const };
  expect(describeMoves([moved, { place: blockIsland, movedNm: 0.7, leastDepth: 'off' }])).toBe(
    'Newport moved 0.5 nm to the water, Block Island 0.7 nm.',
  );
  expect(describeMoves([{ place: blockIsland, movedNm: 0, leastDepth: 'off' }, moved])).toBe(
    'Newport moved 0.5 nm to the water.',
  );
  // Where there is no chart, nobody knows how deep it is.
  expect(describeMoves([{ ...moved, leastDepth: '6ft' }])).toBe(
    'Newport moved 0.5 nm to the water, 6 ft or deeper where there is a chart.',
  );
  expect(describeMoves([{ place: null, movedNm: 0, leastDepth: 'off' }])).toBe('');
  expect(describeMoves([{ ...moved, movedNm: 1.03 }, moved])).toBe(
    'Newport moved 1.0 nm to the water, Newport 0.5 nm. That is more than 1 nm from Newport, so look on the chart where the route begins and ends.',
  );
  // That one has a sentence of its own.
  expect(describeMoves([{ ...moved, place: { ...newport, warning: 'Look.' } }])).toBe('');
  expect(describeMoves([{ ...moved, movedNm: 1 }])).toBe('Newport moved 1.0 nm to the water.');
});
