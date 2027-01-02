/**
 * Starts at well known harbors on the real map. GitHub has no map files when it runs the tests, so
 * there all of these are skipped. Run them here before a release, with the files in public/map:
 * `npx vitest run src/page/harbors.test.ts`
 */

import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { Coastline, initSync } from '../engine/pkg/weather_router_web.js';
import { landTiles, type LeastDepth } from '../land/landFolder';
import { areaAround } from '../passageArea';
import type { Position } from '../position';
import { moveToFarWater, moveToWater, placeAt, readPlace } from './places';

const MAP = new URL('../../public/map/', import.meta.url);
const PLACES = new URL('../places/places.json', import.meta.url);
const WASM = new URL('../engine/pkg/weather_router_web_bg.wasm', import.meta.url);
const IS_HERE = existsSync(new URL('noaa-charts/shallow-6ft/tiles.json', MAP));
const SLOW_MS = 100_000;

const HARBORS = `
Hyannis MA; Nantucket MA; Woods Hole MA; Edgartown MA; Newport RI; Block Island RI; Portland ME;
Boothbay Harbor ME; Rockland ME; Bar Harbor ME; Camden ME; Marblehead MA; Provincetown MA;
Boston MA; Gloucester MA; Portsmouth NH; Plymouth MA; New Bedford MA; New London CT; Stamford
CT; Port Jefferson NY; New Haven CT; New York City NY; Atlantic City NJ; Cape May NJ; Lewes DE;
Annapolis MD; Solomons MD; Saint Michaels MD; Baltimore MD; Cape Charles VA; Norfolk VA; Hampton
VA; Beaufort NC; Wrightsville Beach NC; Charleston SC; Beaufort SC; Georgetown SC; Savannah GA;
Saint Augustine FL; Fernandina Beach FL; Fort Lauderdale FL; Miami FL; Key Largo FL; Key West
FL; Marathon FL; Naples FL; St. Petersburg FL; Sarasota FL; Clearwater FL; Pensacola FL; Destin
FL; Gulfport MS; Dauphin Island AL; Galveston TX; Freeport TX; Corpus Christi TX; Port Aransas
TX; San Diego CA; Avalon CA; Newport Beach CA; Marina del Rey CA; Santa Barbara CA; Oceanside
CA; Sausalito CA; Half Moon Bay CA; Berkeley CA; Monterey CA; Santa Cruz CA; Seattle WA; Port
Townsend WA; Friday Harbor WA; Bainbridge Island WA; Bellingham WA; Tacoma WA; Chicago IL;
Michigan City IN; Milwaukee WI; Mackinac Island MI; Harbor Springs MI; Cheboygan MI; Charlevoix
MI; Cleveland OH; Sandusky OH; Detroit MI; Port Clinton OH; Bayfield WI; Ashland WI; Mystic CT;
Oyster Bay NY; City Island NY; Fort Myers FL; Mobile AL; Traverse City MI; Put-in-Bay OH;
Buffalo NY; San Francisco CA; Oxford MD; Rock Hall MD; Deltaville VA; Oriental NC; Southport NC;
Hilton Head Island SC; Brunswick GA; Cape Canaveral FL; West Palm Beach FL; Punta Gorda FL;
Venice FL; Panama City FL; Biloxi MS; New Orleans LA; Rockport TX; South Padre Island TX; Morro
Bay CA; Long Beach CA; Newport OR; Astoria OR; Anacortes WA; Everett WA; Olympia WA; Duluth MN;
Marquette MI; Muskegon MI; Erie PA; Rochester NY; Oswego NY; Sag Harbor NY; Greenport NY;
Montauk NY; Essex CT; Bristol RI; Marion MA; Falmouth MA; Chatham MA; Kennebunkport ME; Castine
ME; Burlington VT; Sturgeon Bay WI; Honolulu HI; Juneau AK
`
  .replace(/\s+/g, ' ')
  .split(';')
  .map((name) => name.trim());

/** The town is 6 miles from Lake Ontario, and the page looks 4 miles far. */
const INLAND = ['Rochester NY'];

/**
 * Names that get water of 6 feet on the other side of the land and a warning, each with what the
 * chart shows. Open water has 200 yards of room on all sides.
 */
const ACROSS_LAND: Record<string, string> = {
  'Key Largo FL': 'The bay side is 5 feet deep, and the nearest 6 feet are on the ocean side.',
  'Naples FL': 'The bay is shallow next to its narrow channel, and the sea is behind the town.',
  'Clearwater FL': 'The nearest 6 feet that lead out are in the Gulf behind Clearwater Beach.',
  'Dauphin Island AL': 'The bay is 1 to 3 feet deep, and the sea is behind the island.',
  'Mystic CT': 'The cove below the town is shallow, and the sound is 2.7 miles away by water.',
  'Mobile AL': 'The nearest open water is Polecat Bay, and the deep river is behind Pinto Island.',
  'Deltaville VA':
    'The nearest open water is a creek in the north, and the 6 feet are in the south.',
  'West Palm Beach FL':
    'Lake Worth is shallow next to its channel, and the sea is behind Palm Beach.',
  'Biloxi MS': 'The channel at the town is narrow, and the sound is behind Deer Island.',
  'Morro Bay CA': 'The channel is narrow, and the sea is behind the sand spit.',
  'Muskegon MI': 'The nearest open water is Mona Lake, 3 miles south, which the map has closed.',
  'Chatham MA': 'The harbor is shallow, and the sea is behind Nauset Beach.',
};

// The page loads the engine by its address, which only a browser can.
beforeAll(() => initSync({ module: readFileSync(WASM) }));
beforeEach(() => {
  vi.stubGlobal('fetch', (url: string) => {
    const path = url.split('/map/')[1];
    const file = path ? new URL(path, MAP) : PLACES;
    return Promise.resolve(new Response(readFileSync(file)));
  });
  return () => vi.unstubAllGlobals();
});

async function startsAt(names: string[], leastDepth: LeastDepth) {
  const [refused, warned]: [string[], string[]] = [[], []];
  for (const name of names) {
    try {
      const { place } = await moveToWater(await readPlace(name), leastDepth);
      if (place.warning) warned.push(name);
    } catch {
      refused.push(name);
    }
  }
  return { refused, warned };
}

async function isWayOpen(start: Position, finish: Position, leastDepth: LeastDepth) {
  const ends = [start, finish];
  const coastline = new Coastline(await landTiles(leastDepth).load(areaAround(ends, ends)));
  try {
    return JSON.parse(coastline.way_over_water(JSON.stringify({ start, finish }))) !== null;
  } catch {
    return false;
  } finally {
    coastline.free();
  }
}

describe.skipIf(!IS_HERE)('on the real map', () => {
  test('no harbor is refused or warned of with the depth off', { timeout: SLOW_MS }, async () => {
    expect(await startsAt(HARBORS, 'off')).toEqual({ refused: INLAND, warned: [] });
  });

  test('only these harbors get a warning at 6 feet', { timeout: SLOW_MS }, async () => {
    const warned = HARBORS.filter((name) => name in ACROSS_LAND);
    expect(warned).toHaveLength(Object.keys(ACROSS_LAND).length);
    expect(await startsAt(HARBORS, '6ft')).toEqual({ refused: INLAND, warned });
  });

  test('a start in Moriches Bay never ends up in the sea', { timeout: SLOW_MS }, async () => {
    const boat = placeAt({ latDeg: 40.794, lonDeg: -72.796 });
    const { place } = await moveToWater(boat, 'off');
    expect(place.latDeg).toBeGreaterThan(40.77);
    for (const depth of ['3ft', '6ft', '12ft'] as const) {
      await expect(moveToWater(boat, depth)).rejects.toThrow('on the other side of the land');
    }
  });

  test('a boat in closed water close to the sea is moved there with a warning', async () => {
    for (const boat of [
      // The waterway behind the beach at Hollywood in Florida, and a marina at Dana Point.
      { latDeg: 26 + 1.2 / 60, lonDeg: -80 - 7.05 / 60 },
      { latDeg: 33.46, lonDeg: -117.696 },
    ]) {
      const { place, movedNm } = await moveToWater(placeAt(boat), 'off');
      expect(movedNm).toBeLessThan(0.5);
      expect(place.warning).toContain('on the other side of the land');
    }
  });

  test('Babylon gets no warning, because the way along the shore is straight', async () => {
    expect(await startsAt(['Babylon NY'], '3ft')).toEqual({ refused: [], warned: [] });
  });

  test('Marathon works at 3 feet as it does at 6', { timeout: SLOW_MS }, async () => {
    expect(await startsAt(['Marathon FL'], '3ft')).toEqual({ refused: [], warned: [] });
  });

  test.each([
    ['St. Petersburg FL', 'Sarasota FL', '6ft'],
    ['Muskegon MI', 'Milwaukee WI', 'off'],
  ] as const)('%s to %s works with the second choice of water', async (from, to, leastDepth) => {
    const asked = await Promise.all([from, to].map(readPlace));
    const first = await Promise.all(asked.map((place) => moveToWater(place, leastDepth)));
    const second = await Promise.all(
      asked.map(async (place, i) => {
        const found = first[i]?.place ?? place;
        return (await moveToFarWater(place, found, leastDepth))?.place ?? found;
      }),
    );
    const isOpen = ([start, finish]: Position[]) =>
      start && finish && isWayOpen(start, finish, leastDepth);
    expect(await isOpen(first.map(({ place }) => place))).toBe(false);
    expect(await isOpen(second)).toBe(true);
    expect(second[0]?.warning).toContain('on the other side of the land');
  });

  test('no other harbor has a second choice at 6 feet', { timeout: SLOW_MS }, async () => {
    const moved: string[] = [];
    for (const name of HARBORS.filter((one) => !INLAND.includes(one))) {
      const asked = await readPlace(name);
      const { place } = await moveToWater(asked, '6ft');
      if (await moveToFarWater(asked, place, '6ft')) moved.push(name);
    }
    expect(moved).toEqual(['St. Petersburg FL', 'Sarasota FL']);
  });
});
