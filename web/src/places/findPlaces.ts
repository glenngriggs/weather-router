/** Finds harbors, ports, towns, capes and islands by name. The list loads on first use. */

import { fetchJson } from '../fetchJson';
import { zoneAt } from '../format/times';
import type { Position } from '../position';
import { formatPosition } from './coordinates';
import placesUrl from './places.json?url';

/** The page shows this when the list comes back empty. The list has no search for typing errors. */
export const NOTHING_FOUND =
  'No place with this name was found. A position always works, such as 41 53.4 N 87 35.1 W.';

/** What fits under a text field. */
const MOST_FOUND = 8;

/** Letters that do not come apart into a plain letter and an accent. */
const PLAIN_LETTERS: Record<string, string> = {
  æ: 'ae',
  ð: 'd',
  ø: 'o',
  œ: 'oe',
  ß: 'ss',
  þ: 'th',
};

/** Any of these can stand for another in its row. "Pt" can be a point or a port. */
const SAME_WORDS = [
  ['saint', 'sint', 'st'],
  ['sainte', 'ste'],
  ['fort', 'ft'],
  ['mount', 'mt'],
  ['point', 'pt'],
  ['port', 'pt'],
];

/** How sailors write some countries and islands. */
const SHORT_NAMES: Record<string, string[]> = {
  'United States': ['USA', 'US'],
  'United Kingdom': ['UK'],
  'U.S. Virgin Islands': ['USVI'],
  'British Virgin Islands': ['BVI'],
};

/** Ranks from here on have words that only start the name of a region. */
const REGION_START_RANK = 3;
const LAST_RANK = 6;

export interface FoundPlace extends Position {
  /** "Newport" */
  name: string;
  /** "Newport, Rhode Island", with the position too if that still fits two places. */
  label: string;
  /** From GeoNames, which knows it better near borders than zoneAt does. */
  zone: string;
}

/** One entry of places.json, which make_places.py writes. */
interface RegionEntry {
  /** A state of the US, a province of Canada, a nation of Britain, an island group or a country. */
  name: string;
  /** "RI" or, for a country, "VI". Empty for the nations of Britain and for island groups. */
  letters: string;
  /** Empty if the region is a country itself. */
  country: string;
  /** The time zone of most of its places. */
  zone: string;
  /**
   * Importance is a small number. One more stands for twice as many people. The zone is only there
   * if it differs from that of the region, and empty if GeoNames has none or a wrong one.
   */
  places: [name: string, latDeg: number, lonDeg: number, importance: number, zone?: string][];
}

/** The words of a name, each with all its spellings. */
type Words = string[][];

interface Region {
  words: Words;
  /** All that people write after the name of a place: "Rhode Island", "RI", "RI, USA" or "USA". */
  names: Words[];
}

interface Place extends FoundPlace {
  importance: number;
  words: Words;
  region: Region;
}

let places: Promise<Place[]> | null = null;

/** The best matches first. Every word that was typed has to start a word of the place. */
export async function findPlaces(typed: string): Promise<FoundPlace[]> {
  const typedWords = plainWords(typed);
  if (typedWords.length === 0) return [];
  const found = (await loadPlaces())
    .map((place) => ({ place, rank: rankOf(place, typedWords) }))
    .filter(({ rank }) => rank !== null)
    .sort((a, b) => Number(a.rank) - Number(b.rank) || b.place.importance - a.place.importance)
    .slice(0, MOST_FOUND)
    .map(({ place }) => place);
  return found.map(({ name, label, latDeg, lonDeg, zone }) => {
    const position = { latDeg, lonDeg };
    const isAlone = found.filter((other) => other.label === label).length === 1;
    const fullLabel = isAlone ? label : `${label}, ${formatPosition(position)}`;
    return { ...position, name, label: fullLabel, zone: zone || zoneAt(position) };
  });
}

/** 0 is the best match, and null is none. */
function rankOf({ words, region }: Place, typed: string[]): number | null {
  // The last words can be a region, as in "Falmouth MA".
  const ranks = typed.map((_, i) => {
    const nameRank = rankOfName(words, typed.slice(0, i + 1));
    if (nameRank === null) return LAST_RANK;
    const rest = typed.slice(i + 1);
    if (rest.length === 0) return nameRank;
    const regionRanks = region.names.map((name) => rankOfName(name, rest));
    if (regionRanks.includes(0)) return nameRank;
    return regionRanks.includes(1) ? REGION_START_RANK + nameRank : LAST_RANK;
  });
  const best = Math.min(...ranks);
  if (best < LAST_RANK) return best;
  const everywhere = [...words, ...region.words];
  return typed.every((start) => startsAny(everywhere, start)) ? LAST_RANK : null;
}

/**
 * 0 for the whole name, 1 for its start, 2 if every word starts some word of it or if only the
 * spaces are missing, or null.
 */
function rankOfName(words: Words, typed: string[]): number | null {
  const isWhole = typed.every((word, i) => words[i]?.includes(word));
  if (isWhole && typed.length === words.length) return 0;
  if (typed.every((start, i) => startsAny(words.slice(i, i + 1), start))) return 1;
  if (typed.every((start) => startsAny(words, start))) return 2;
  // "Hopetown" for Hope Town.
  const asOneWord = words.map(([word]) => word).join('');
  return typed.length === 1 && asOneWord.startsWith(typed[0] ?? '') ? 2 : null;
}

function startsAny(words: Words, start: string): boolean {
  return words.some((spellings) => spellings.some((word) => word.startsWith(start)));
}

function loadPlaces(): Promise<Place[]> {
  places ??= readPlaces().catch((error: unknown) => {
    // The next key press tries again.
    places = null;
    throw error;
  });
  return places;
}

async function readPlaces(): Promise<Place[]> {
  const entries = (await fetchJson(placesUrl, 'The list of places')) as RegionEntry[];
  return entries.flatMap((entry) => {
    const region = { words: wordsOf(entry.name), names: namesOf(entry).map(wordsOf) };
    return entry.places.map(([name, latDeg, lonDeg, importance, zone = entry.zone]) => ({
      name,
      label: `${name}, ${entry.name}`,
      latDeg,
      lonDeg,
      zone,
      importance,
      words: wordsOf(name),
      region,
    }));
  });
}

function namesOf({ name, letters, country }: RegionEntry): string[] {
  const withShort = (long: string) => (long ? [long, ...(SHORT_NAMES[long] ?? [])] : []);
  const own = letters ? [...withShort(name), letters] : [name];
  const countries = withShort(country);
  return [...own, ...countries, ...own.flatMap((first) => countries.map((c) => `${first} ${c}`))];
}

function wordsOf(name: string): Words {
  return plainWords(name).map((word) => {
    const spellings = SAME_WORDS.filter((row) => row.includes(word)).flat();
    return spellings.length > 0 ? spellings : [word];
  });
}

/** Small letters without accents, dots and apostrophes. "The" only counts if it stands alone. */
function plainWords(text: string): string[] {
  const words = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\p{M}.'’‘ʻʼ]/gu, '')
    .replace(/[æðøœßþ]/g, (letter) => PLAIN_LETTERS[letter] ?? letter)
    // Not only "harbour", so that it is found before the last letter is typed.
    .replace(/\bharbou/g, 'harbo')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');
  return words.length > 1 ? words.filter((word) => word !== 'the') : words;
}
