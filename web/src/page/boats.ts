/** The boats on the site, with everything the page says about them. */

import raceChecks from '../../../boats/race-checks.json';
import type { Limits } from '../engine/engine';
import {
  startingLimits,
  type BoatSpecs,
  type Mode,
  type PassageLimit,
  type RaceCheck,
  type StartingLimit,
} from '../planning/boats';
import type { OwnLimits } from './settings';

export interface Boat {
  /** The name of its files. */
  id: string;
  name: string;
  /** What sets this one apart, such as "rotating carbon mast". */
  version: string;
  /** The others are trimarans with a board that comes up. */
  hasFixedKeel: boolean;
  check: RaceCheck;
  startingLimits: Record<PassageLimit, StartingLimit>;
}

export interface BoatFile {
  sail_sets: { name: string; max_wind_kn: number; racing_max_wind_kn?: number; why?: string }[];
  version_why?: string;
  sail_sets_why?: string;
  specs: Record<string, SpecEntry>;
}

interface SpecEntry {
  unit: string;
  chosen: number;
  why: string;
  values: { value: number; source: string; note?: string }[];
}

/** The mean error at which a boat gets a grade. See docs/BOATS.md. */
const LARGEST_ERROR = 0.1;

const SPECS = '../../../boats/specs/';
const DATA = '../../../boats/data/';

// These parts are in the page from the start, and the rest of the files loads when it is asked for.
const names = import.meta.glob<string>('../../../boats/specs/*.json', {
  import: 'name',
  eager: true,
});
const versions = import.meta.glob<string>('../../../boats/specs/*.json', {
  import: 'version',
  eager: true,
});
const kinds = import.meta.glob<string>('../../../boats/specs/*.json', {
  import: 'kind',
  eager: true,
});
const passageLimits = import.meta.glob<BoatSpecs['passage_limits']>('../../../boats/specs/*.json', {
  import: 'passage_limits',
  eager: true,
});
const specFiles = import.meta.glob<string>('../../../boats/specs/*.json', {
  query: '?raw',
  import: 'default',
});
const tables = import.meta.glob<string>('../../../boats/data/*-{light,loaded}.json', {
  query: '?raw',
  import: 'default',
});

const checks = raceChecks as unknown as Partial<Record<string, RaceCheck>>;

const everyBoat: Boat[] = Object.entries(names).flatMap(([path, name]) => {
  const id = path.slice(SPECS.length, -'.json'.length);
  const [check, limits] = [checks[id], passageLimits[path]];
  if (!check || !limits) return [];
  const version = versions[path] ?? '';
  const boat = { name, passage_limits: limits };
  const hasFixedKeel = kinds[path] === 'monohull';
  return { id, name, version, hasFixedKeel, check, startingLimits: startingLimits(boat) };
});

/** Trimarans first. */
export const BOATS = everyBoat.toSorted((a, b) => Number(a.hasFixedKeel) - Number(b.hasFixedKeel));

export function boatOf(id: string): Boat {
  const boat = BOATS.find((other) => other.id === id);
  if (!boat) throw new Error('This boat is not on the list. Choose another one.');
  return boat;
}

/** The speed table as text, the way the router wants it. */
export function loadTable({ id, name }: Boat, mode: Mode): Promise<string> {
  const weight = isLight(mode) ? 'light' : 'loaded';
  return load(tables[`${DATA}${id}-${weight}.json`], `The speeds of the ${name}`);
}

export async function loadBoatFile({ id, name }: Boat): Promise<BoatFile> {
  const text = await load(specFiles[`${SPECS}${id}.json`], `The specs of the ${name}`);
  return JSON.parse(text) as BoatFile;
}

/** How far the boat reaches below the water, in meters. */
export type Drafts = KeelDraft | BoardDrafts;

/** A fixed keel, always this deep. */
export interface KeelDraft {
  keelM: number;
}

export interface BoardDrafts {
  boardDownM: number;
  /** Of the main hull alone, with the board up. The rudder reaches deeper. */
  hullM: number;
  /** Null if we do not know. */
  rudder: Rudder | null;
}

export interface Rudder {
  depthM: number;
  /** Whose drawing it was measured on. */
  drawingOf: string;
}

/**
 * The specs have these only in the notes of rudder_area_m2, and only where the drawing shows the
 * water. For the other boats the notes do not say how deep the rudder reaches.
 */
const RUDDERS: Partial<Record<string, Rudder>> = {
  'corsair-31-rotating-aluminum-mast': { depthM: 0.97, drawingOf: 'F-31R' },
  'corsair-970-cruze': { depthM: 1.09, drawingOf: 'Corsair 970 Cruze' },
  'corsair-970-sport': { depthM: 1.09, drawingOf: 'Corsair 970 Cruze' },
  'f-27': { depthM: 0.94, drawingOf: 'F-27' },
  'f-27-formula': { depthM: 0.94, drawingOf: 'F-27' },
  'f-28': { depthM: 0.85, drawingOf: 'F-28R' },
  'f-28r': { depthM: 0.85, drawingOf: 'F-28R' },
  'f-31-fixed-mast': { depthM: 0.9, drawingOf: 'F-31' },
  'f-31r': { depthM: 0.97, drawingOf: 'F-31R' },
};

export async function loadDrafts(boat: Boat): Promise<Drafts> {
  const { specs } = await loadBoatFile(boat);
  // In the specs a keel is a board that never comes up.
  const [down, hull] = [specs.draft_board_down_m, specs.main_hull_draft_m];
  if (!down || !hull) throw new Error(`Nothing says how much water the ${boat.name} needs.`);
  if (boat.hasFixedKeel) return { keelM: down.chosen };
  return { boardDownM: down.chosen, hullM: hull.chosen, rudder: RUDDERS[boat.id] ?? null };
}

async function load(file: (() => Promise<string>) | undefined, what: string): Promise<string> {
  const text = await file?.().catch(() => undefined);
  if (text === undefined) {
    throw new Error(`${what} could not be loaded. Check the connection and reload the page.`);
  }
  return text;
}

/** Only Race. The other table also keeps to the lower sail limits that the manual has for cruising. */
export function isLight(mode: Mode): boolean {
  return mode === 'race';
}

/**
 * For the list of boats: "F-27, no grade, race times 13.8% off". Without the builder, because the field
 * would cut off the error at the end.
 */
export function shortLabel({ name, check }: Boat): string {
  return `${name.replace('Beneteau ', '')}, ${gradeOf(check)}, ${errorOf(check)}`;
}

/** "no grade" or "grade B" */
export function gradeOf(check: RaceCheck): string {
  return check.grade ? `grade ${check.grade}` : 'no grade';
}

/** "race times 13.8% off", or that there is no number. */
export function errorOf(check: RaceCheck): string {
  return check.error !== null ? `race times ${formatShare(check.error)} off` : 'not checked';
}

/** What the grade means, in whole sentences. */
export function explainGrade({ name, check }: Boat): string {
  const { grade, error, races, races_without_answer: missed = 0 } = check;
  if (error === null) {
    const all = races.length + missed;
    if (all === 0)
      return `No grade. We found no race results to check the ${name} against, so nobody knows how far off its times are.`;
    const few = `We have only ${countRaces(all)} of the ${name}, which is too few to say how far off its times are.`;
    return `No grade. ${few}${missed > 0 ? ` In ${missed} of them ${NO_ROUTE}.` : ''}`;
  }
  const found = `In ${countRaces(races.length)} our times for the ${name} were off by ${formatShare(error)} on average.`;
  if (grade) return `Grade ${grade}. ${found}`;
  const reasons = [
    ...(missed > 0
      ? [
          `In ${countRaces(missed, 'more ')} ${NO_ROUTE}, which the average leaves out and which rules out a grade.`,
        ]
      : []),
    ...(error > LARGEST_ERROR ? ['A boat needs 10 percent or less to get a grade.'] : []),
  ];
  const otherwise =
    'That would do, but there are too few races or its weight is not known well enough.';
  return `No grade. ${found} ${reasons.join(' ') || otherwise}`;
}

const NO_ROUTE = 'we found no route although real boats finished';

function countRaces(count: number, more = ''): string {
  return `${count} ${more}${count === 1 ? 'race' : 'races'}`;
}

/** Facts from docs/BOATS.md that the list of races does not show. */
const FEW_BOATS: Partial<Record<string, string>> = {
  'f-28r':
    'One fast boat sailed most of these races, and Race follows it. The others took longer than the table, so it may be too fast for yours.',
  'f-31r':
    'Two boats sailed more than half of these races, and they may be longer than a standard F-31R.',
};

/** What to know before trusting the factors. Empty if there is nothing. */
export function explainFactors({ id, check }: Boat): string {
  const known = FEW_BOATS[id];
  if (known) return known;
  return check.performance.race > 1
    ? 'Race is above 100 percent because it is set for the faster quarter of a fleet.'
    : '';
}

function formatShare(share: number): string {
  return `${(share * 100).toFixed(1)}%`;
}

const NO_LIMITS: Limits = {
  windKn: null,
  gustKn: null,
  waveHeightM: null,
  windOnTheBowKn: null,
  wavesOnTheBowM: null,
  wavesFromBehindM: null,
};

/** Those of the specs, unless the sailor set another one. Race has none. */
export function limitsFor(boat: Boat, own: OwnLimits, mode: Mode): Limits {
  if (mode === 'race') return NO_LIMITS;
  const { windKn, gustKn, waveHeightM } = boat.startingLimits;
  return {
    ...NO_LIMITS,
    windKn: windKn.value,
    gustKn: gustKn.value,
    waveHeightM: waveHeightM.value,
    ...own.limits,
  };
}
