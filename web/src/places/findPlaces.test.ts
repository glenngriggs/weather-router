import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { formatZone } from '../format/times';
import { readPosition } from './coordinates';
import { NOTHING_FOUND } from './findPlaces';

const FILE = readFileSync(new URL('places.json', import.meta.url));
/** What a visitor may have to load for typing a name. */
const MOST_BYTES = 300_000;

const load = vi.fn(() => Promise.resolve(new Response(FILE)));

beforeEach(() => {
  // The list stays loaded, so each test starts with a fresh copy of the module.
  vi.resetModules();
  load.mockClear();
  vi.stubGlobal('fetch', load);
});
afterEach(() => vi.unstubAllGlobals());

async function find(typed: string) {
  const { findPlaces } = await import('./findPlaces');
  return findPlaces(typed);
}

async function labelsFor(typed: string): Promise<string[]> {
  return (await find(typed)).map(({ label }) => label);
}

test('loads the list once, and only when someone types', async () => {
  expect(await labelsFor('  ')).toEqual([]);
  expect(load).not.toHaveBeenCalled();
  await labelsFor('chi');
  await labelsFor('chicago');
  expect(load).toHaveBeenCalledTimes(1);
});

test('tries again after the list could not be loaded', async () => {
  load.mockImplementationOnce(() => Promise.resolve(new Response(null, { status: 404 })));
  await expect(labelsFor('chicago')).rejects.toThrow('The list of places could not be loaded');
  expect((await labelsFor('chicago'))[0]).toBe('Chicago, Illinois');
});

test('tells places with the same name apart', async () => {
  const labels = await labelsFor('Newport');
  expect(labels).toEqual(
    expect.arrayContaining(['Newport, Rhode Island', 'Newport, Oregon', 'Newport, California']),
  );
});

test('adds the position where the state or country is not enough', async () => {
  const labels = await labelsFor('sandy cay bahamas');
  expect(labels.length).toBeGreaterThan(1);
  for (const label of labels) expect(label).toMatch(/^Sandy Cay, Bahamas, \d+ \d\d\.\d N/);
  expect(new Set(labels).size).toBe(labels.length);
});

test.each([
  ['newport ri', 'Newport, Rhode Island'],
  ['Newport, Rhode Island', 'Newport, Rhode Island'],
  // The larger one, although Maine comes first in the file.
  ['portland', 'Portland, Oregon'],
  ['victoria bc', 'Victoria, British Columbia'],
  ['mackinac', 'Mackinac Island, Michigan'],
  ['point betsie', 'Point Betsie, Michigan'],
  ['betsie', 'Point Betsie, Michigan'],
  ['block isl', 'Block Island, Rhode Island'],
  ['nassau', 'Nassau, Bahamas'],
  ['hamilton bermuda', 'Hamilton, Bermuda'],
  ['cape hatteras', 'Cape Hatteras, North Carolina'],
  ['road town', 'Road Town, British Virgin Islands'],
  ['horta', 'Horta, Azores'],
  ['hilo', 'Hilo, Hawaii'],
  // The letters of a state come before the start of a name such as Maine or Canary Islands.
  ['Falmouth MA', 'Falmouth, Massachusetts'],
  ['Rockport MA', 'Rockport, Massachusetts'],
  ['Long Beach CA', 'Long Beach, California'],
  ['Santa Cruz CA', 'Santa Cruz, California'],
  ['Grand Marais MI', 'Grand Marais, Michigan'],
  ['Newport, RI, USA', 'Newport, Rhode Island'],
  ['Newport, RI, U', 'Newport, Rhode Island'],
  ['Halifax, Nova Scotia, Canada', 'Halifax, Nova Scotia'],
  ['Cowes UK', 'Cowes, England'],
  ['St Croix VI', 'Saint Croix, U.S. Virgin Islands'],
  ['Saint John USVI', 'Saint John, U.S. Virgin Islands'],
  ['tortola bvi', 'Tortola, British Virgin Islands'],
  ['Horta, Portugal', 'Horta, Azores'],
  ['Nassau, The Bahamas', 'Nassau, Bahamas'],
  // Where sailors go, before larger or smaller places with the same name.
  ['Los Angeles', 'Los Angeles, California'],
  ['English Harbour', 'English Harbour, Antigua and Barbuda'],
  ['Sandy Hook', 'Sandy Hook, New Jersey'],
  ['Red Hook', 'Red Hook, U.S. Virgin Islands'],
  ['Saba', 'Saba, Bonaire, Saint Eustatius and Saba'],
  ['St Barths', 'Saint Barths, Saint Barthelemy'],
  ['Hopetown', 'Hope Town, Bahamas'],
  ['Isles of Shoals', 'Isles of Shoals, New Hampshire'],
  ['fastnet', 'Fastnet Rock, Ireland'],
  ['needles', 'The Needles, England'],
  // Short and long spellings.
  ['Ft Lauderdale', 'Fort Lauderdale, Florida'],
  ['Pt Judith', 'Point Judith, Rhode Island'],
  ['Pt Jefferson NY', 'Port Jefferson, New York'],
  ['Mt Desert Island', 'Mount Desert Island, Maine'],
  ['Saint Petersburg', 'St. Petersburg, Florida'],
  ['Marsh Harbor', 'Marsh Harbour, Bahamas'],
  ['English Harbor', 'English Harbour, Antigua and Barbuda'],
  ['English Harbou', 'English Harbour, Antigua and Barbuda'],
])('finds %s', async (typed, label) => {
  expect((await labelsFor(typed))[0]).toBe(label);
});

test.each([
  ['a coruna', 'A Coruña'],
  ['sao vicente', 'São Vicente'],
  ['saint georges', "St. George's"],
  ['les sables dolonne', "Les Sables-d'Olonne"],
  ['helsingor', 'Helsingør'],
  ['HELSINGØR', 'Helsingør'],
  ['st maarten', 'Sint Maarten'],
  ['sint georges', "St. George's"],
  // Before the word is complete.
  ['sain petersburg', 'St. Petersburg'],
])('for %s, finds %s', async (typed, name) => {
  expect((await labelsFor(typed)).join()).toContain(name);
});

test('shows no more than fit under the field', async () => {
  expect(await labelsFor('port')).toHaveLength(8);
});

test('puts names before regions', async () => {
  const labels = await labelsFor('virginia');
  // Norfolk is in Virginia, and larger than all places that are named so.
  const norfolk = labels.indexOf('Norfolk, Virginia');
  expect(norfolk).toBeGreaterThan(0);
  for (const label of labels.slice(0, norfolk)) expect(label).toMatch(/Virginia.*,/);
  for (const label of labels.slice(norfolk)) expect(label).not.toMatch(/Virginia.*,/);
});

test.each([
  // Next to Canada, Haiti, Newfoundland and Saint Pierre, where tz-lookup takes the neighbor's.
  ['Eastport ME', 'EST'],
  ['Lubec', 'EST'],
  ['Grand Turk', 'EST'],
  ['Saint-Pierre, Saint Pierre and Miquelon', 'GMT-3'],
  ['Petersburg AK', 'AKST'],
  // GeoNames has no zone or a wrong one, so these come from tz-lookup.
  ['Playa Blanca Port', 'GMT+0'],
  ['Fowey Rocks', 'EST'],
  ['Chausey Port', 'GMT+1'],
])('knows the time zone of %s', async (typed, zoneName) => {
  const [place] = await find(typed);
  expect(formatZone(Date.UTC(2027, 0, 15) / 1000, place?.zone ?? '')).toBe(zoneName);
});

test('says how to go on when nothing is found', async () => {
  expect(await find('xyzzy')).toEqual([]);
  const example = /\d.*[EW]/.exec(NOTHING_FOUND)?.[0] ?? '';
  expect(() => readPosition(example)).not.toThrow();
});

test('holds nothing but places on the earth, in a small file', () => {
  const regions = JSON.parse(FILE.toString()) as { places: [string, number, number, number][] }[];
  const places = regions.flatMap((region) => region.places);
  expect(places.length).toBeGreaterThan(20_000);
  for (const [name, latDeg, lonDeg] of places) {
    if (!name || Math.abs(latDeg) > 90 || Math.abs(lonDeg) > 180) throw new Error(`Bad: ${name}`);
  }
  expect(gzipSync(FILE).length).toBeLessThan(MOST_BYTES);
});
