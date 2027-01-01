import { afterEach, expect, test, vi } from 'vitest';
import { LandTiles, tilesIn } from './landTiles';

afterEach(() => vi.unstubAllGlobals());

const FIJI = { southDeg: -18, westDeg: 177, northDeg: -16, eastDeg: -179 };

test('takes every tile that the area touches', () => {
  const box = { southDeg: 41, westDeg: -88, northDeg: 46, eastDeg: -84 };
  expect(tilesIn(box)).toEqual(['40_-90', '40_-85', '45_-90', '45_-85']);
});

test('goes on past the date line', () => {
  expect(tilesIn(FIJI)).toEqual(['-20_175', '-20_-180']);
});

/** Answers with one tile that exists, after some answers that fail. */
function serve(failures: number) {
  const asked: string[] = [];
  vi.stubGlobal('fetch', (url: string) => {
    asked.push(url);
    if (asked.length <= failures) return Promise.resolve(new Response(null, { status: 503 }));
    const body = url.endsWith('tiles.json') ? '["-20_175"]' : 'coast';
    return Promise.resolve(new Response(body));
  });
  return asked;
}

test('tries again when the line fails once, and loads each tile only once', async () => {
  const asked = serve(1);
  const land = new LandTiles('map/');
  expect(land.holds(FIJI)).toBe(false);
  expect(await land.load(FIJI)).toHaveLength(1);
  expect(land.holds(FIJI)).toBe(true);
  await land.load(FIJI);
  expect(asked).toEqual(['map/tiles.json', 'map/tiles.json', 'map/-20_175.bin']);
});

test('takes a tile from the first folder that has it', async () => {
  const lists: Record<string, string> = {
    'shallow/tiles.json': '["-20_175"]',
    'land/tiles.json': '["-20_175","-20_-180"]',
  };
  vi.stubGlobal('fetch', (url: string) => Promise.resolve(new Response(lists[url] ?? url)));
  const tiles = await new LandTiles('shallow/', 'land/').load(FIJI);
  expect(tiles.map((tile) => new TextDecoder().decode(tile)).sort()).toEqual([
    'land/-20_-180.bin',
    'shallow/-20_175.bin',
  ]);
});

test('never treats a coastline that did not load as open water', async () => {
  serve(2);
  await expect(new LandTiles('map/').load(FIJI)).rejects.toThrow('coastline could not be loaded');
});

test('never takes the land alone when the shallow water did not load', async () => {
  vi.stubGlobal('fetch', (url: string) =>
    Promise.resolve(
      url.startsWith('land/') || url.endsWith('.json')
        ? new Response('["-20_175"]')
        : new Response(null, { status: 404 }),
    ),
  );
  await expect(new LandTiles('shallow/', 'land/').load(FIJI)).rejects.toThrow('could not');
});
