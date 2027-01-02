import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { initSync } from '../engine/pkg/weather_router_web.js';
import { LandTiles } from '../land/landTiles';
import { distanceNm, type Position } from '../position';
import { isOnLand, isSameWater, nearestWater, waterThatLeadsFar } from './nearestWater';

const WASM = new URL('../engine/pkg/weather_router_web_bg.wasm', import.meta.url);

// The page loads the engine by its address, which only a browser can.
beforeAll(() => initSync({ module: readFileSync(WASM) }));
afterEach(() => vi.unstubAllGlobals());

type Line = [latDeg: number, lonDeg: number][];

interface TestTile {
  corner: [southDeg: number, westDeg: number];
  cornerIsLand: boolean;
  lines: Line[];
}

function numberBytes(value: number): number[] {
  return value < 0x80 ? [value] : [(value & 0x7f) | 0x80, ...numberBytes(value >> 7)];
}

function signedBytes(value: number): number[] {
  return numberBytes(value < 0 ? -2 * value - 1 : 2 * value);
}

/** Writes a tile as docs/LAND_FILE.md says. */
function landFile({ corner, cornerIsLand, lines }: TestTile): Uint8Array<ArrayBuffer> {
  const lineBytes = lines.flatMap((line) => {
    const steps = line.map((point) => point.map((degrees) => Math.round(degrees * 100_000)));
    const changes = steps.flatMap((point, i) =>
      point.map((value, axis) => value - (steps[i - 1]?.[axis] ?? 0)),
    );
    return [...numberBytes(line.length), ...changes.flatMap(signedBytes)];
  });
  const head = [...Buffer.from('WLND'), 1, ...corner.flatMap(signedBytes), Number(cornerIsLand)];
  return new Uint8Array(
    gzipSync(Buffer.from([...head, ...numberBytes(lines.length), ...lineBytes])),
  );
}

function serve(tiles: TestTile[]): void {
  const files = new Map(tiles.map((tile) => [`${tile.corner.join('_')}.bin`, landFile(tile)]));
  vi.stubGlobal('fetch', (url: string) => {
    const names = [...files.keys()].map((name) => name.replace('.bin', ''));
    const body = url === 'land/tiles.json' ? JSON.stringify(names) : files.get(url.slice(5));
    return Promise.resolve(body ? new Response(body) : new Response(null, { status: 404 }));
  });
}

/** Land in the west and a lake in the east, with a creek 150 yards wide a mile from the shore. */
const SHORE_DEG = -87.6;
const LAKE_COAST: TestTile = {
  corner: [40, -90],
  cornerIsLand: true,
  lines: [
    [
      [40, SHORE_DEG],
      [42.5, SHORE_DEG],
      [45, SHORE_DEG],
    ],
    [
      [41.8, -87.624],
      [41.9, -87.624],
      [41.9, -87.622],
      [41.8, -87.622],
      [41.8, -87.624],
    ],
  ],
};

const from = (latDeg: number, lonDeg: number) =>
  nearestWater({ latDeg, lonDeg }, new LandTiles('land/'));

test('leaves a place on water where it is', async () => {
  serve([LAKE_COAST]);
  expect(await from(41.85, -87.5999)).toEqual({ latDeg: 41.85, lonDeg: -87.5999, movedNm: 0 });
});

test('moves a place on land to the lake and not to the creek next to it', async () => {
  serve([LAKE_COAST]);
  const downtown: Position = { latDeg: 41.85, lonDeg: -87.63 };
  const water = await nearestWater(downtown, new LandTiles('land/'));
  expect(water?.latDeg).toBeCloseTo(41.85, 5);
  const shore = { latDeg: 41.85, lonDeg: SHORE_DEG };
  expect(water?.lonDeg).toBeGreaterThan(SHORE_DEG);
  // A tenth of a mile of room, and not much more.
  expect(distanceNm(shore, water ?? downtown)).toBeGreaterThan(0.1);
  expect(distanceNm(shore, water ?? downtown)).toBeLessThan(0.25);
  // So that the page can say how far it is.
  expect(water?.movedNm).toBeCloseTo(distanceNm(downtown, water ?? downtown), 6);
  expect(water?.movedNm).toBeGreaterThan(1.4);
});

test('looks 4 miles far to the east too, where a degree is shorter', async () => {
  serve([LAKE_COAST]);
  const milesInland = (miles: number) =>
    from(41.85, SHORE_DEG - miles / 60 / Math.cos((41.85 * Math.PI) / 180));
  expect((await milesInland(3.8))?.movedNm).toBeCloseTo(3.95, 1);
  expect(await milesInland(4.1)).toBeNull();
});

test('says when there is no water within reach', async () => {
  serve([LAKE_COAST]);
  expect(await from(41.85, -87.8)).toBeNull();
});

test('finds water that leads 10 miles, where a lake of 7 miles is nearer', async () => {
  // The land ends in the sea, 2 miles east of the lake and across the edge of a tile.
  const lake = box([41.94, -85.1], [42.06, -85.05]);
  const shore: Line = [
    [40, -84.99],
    [45, -84.99],
  ];
  serve([
    { corner: [40, -90], cornerIsLand: true, lines: [lake] },
    { corner: [40, -85], cornerIsLand: true, lines: [shore] },
  ]);
  const town: Position = { latDeg: 42, lonDeg: -85.04 };
  expect((await from(42, -85.04))?.lonDeg).toBeLessThan(-85.05);
  const far = await waterThatLeadsFar(town, new LandTiles('land/'));
  expect(far?.lonDeg).toBeGreaterThan(-84.99);
  expect(far?.movedNm).toBeCloseTo(distanceNm(town, far ?? town), 6);
  // In the sea it stays where it is, and too far inland there is none.
  const boat: Position = { latDeg: 42, lonDeg: -84.9 };
  expect(await waterThatLeadsFar(boat, new LandTiles('land/'))).toEqual({ ...boat, movedNm: 0 });
  const inland: Position = { latDeg: 42, lonDeg: -85.2 };
  expect(await waterThatLeadsFar(inland, new LandTiles('land/'))).toBeNull();
});

test('tells land from water that is only too close to the shore', async () => {
  serve([LAKE_COAST]);
  const isLand = (lonDeg: number) => isOnLand({ latDeg: 41.85, lonDeg }, new LandTiles('land/'));
  expect(await isLand(-87.8)).toBe(true);
  expect(await isLand(-87.63)).toBe(true);
  expect(await isLand(SHORE_DEG + 0.0005)).toBe(false);
  expect(await isLand(-87.5)).toBe(false);
});

test('knows that the water behind a cape is not the same', async () => {
  /** A cape a mile wide that reaches 30 miles south. */
  const cape: Line = [
    [45, -87.62],
    [41.5, -87.62],
    [41.5, -87.6],
    [45, -87.6],
  ];
  serve([{ corner: [40, -90], cornerIsLand: false, lines: [cape] }]);
  const is = (latDeg: number, lonDeg: number) =>
    isSameWater({ latDeg: 42, lonDeg: -87.63 }, { latDeg, lonDeg }, new LandTiles('land/'));
  expect(await is(42.02, -87.65)).toBe(true);
  expect(await is(42, -87.63)).toBe(true);
  expect(await is(42, -87.59)).toBe(false);
});

const isSame = ([aLat = 0, aLon = 0]: number[], [bLat = 0, bLon = 0]: number[]) =>
  isSameWater(
    { latDeg: aLat, lonDeg: aLon },
    { latDeg: bLat, lonDeg: bLon },
    new LandTiles('land/'),
  );
const box = ([south = 0, west = 0]: number[], [north = 0, east = 0]: number[]): Line => [
  [south, west],
  [north, west],
  [north, east],
  [south, east],
  [south, west],
];

test('the sea behind a barrier island is another side, even next to an inlet', async () => {
  // A lagoon of a mile, an island of 0.3 miles, and an inlet that begins 0.3 miles further north.
  const shore: Line = [
    [40, -87.66],
    [45, -87.66],
  ];
  const island = box([41.5, -87.637], [42.005, -87.63]);
  serve([{ corner: [40, -90], cornerIsLand: true, lines: [shore, island] }]);
  expect(await isSame([42, -87.655], [42, -87.62])).toBe(false);
  // Out through the inlet, and along the lagoon.
  expect(await isSame([42.006, -87.655], [42.008, -87.62])).toBe(true);
  expect(await isSame([42, -87.655], [41.98, -87.642])).toBe(true);
});

test('water along a shore is the same if the way is as short as the straight line', async () => {
  // The line crosses 0.5 miles of a cape that reaches 30 yards past it.
  const cape = box([42, -87.61], [42.5, -87.6]);
  serve([{ corner: [40, -90], cornerIsLand: false, lines: [cape] }]);
  expect(await isSame([42.0003, -87.63], [42.0003, -87.58])).toBe(true);
  expect(await isSame([42.02, -87.63], [42.02, -87.58])).toBe(false);
});

test('only a short way around a thin wall leads to the same water', async () => {
  const isBehindWall = (endDeg: number, wideDeg: number) => {
    const wall = box([41, -87.6], [endDeg, -87.6 + wideDeg]);
    serve([{ corner: [40, -90], cornerIsLand: false, lines: [wall] }]);
    return isSame([42, -87.6012], [42, -87.5988 + wideDeg]);
  };
  // 0.02 and 0.09 miles wide, and 0.1 and 1.2 miles to its end.
  expect(await isBehindWall(42.002, 0.0005)).toBe(true);
  expect(await isBehindWall(42.002, 0.002)).toBe(false);
  expect(await isBehindWall(42.02, 0.0005)).toBe(false);
});

test('finds water past the shore in the next tile, across the date line', async () => {
  const shore: Line = [
    [-20, -179.99],
    [-15, -179.99],
  ];
  serve([
    { corner: [-20, 175], cornerIsLand: true, lines: [] },
    { corner: [-20, -180], cornerIsLand: true, lines: [shore] },
  ]);
  const water = await from(-17, 179.98);
  expect(water?.latDeg).toBeCloseTo(-17, 5);
  expect(water?.lonDeg).toBeGreaterThan(-179.99 + 0.1 / 60);
  expect(water?.lonDeg).toBeLessThan(-179.98);
});

test('refuses a file that is no land file', async () => {
  vi.stubGlobal('fetch', (url: string) =>
    Promise.resolve(new Response(url.endsWith('.json') ? '["40_-90"]' : gzipSync('something'))),
  );
  await expect(from(41.85, -87.63)).rejects.toThrow('This is not a land file. Reload the page.');
});
