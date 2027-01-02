/** What the sailor has set for good. It stays in this browser and goes nowhere else. */

import type { Limits, Motoring } from '../engine/engine';
import type { North } from '../format/headings';
import type { HeightUnit } from '../format/units';
import type { LeastDepth } from '../land/landFolder';
import type { WindChoice } from '../weather/bestWind';

export type Colors = 'day' | 'night';
/**
 * The shading was called `shading` while it was off at first. The page saved that for everybody, so
 * under its new name it is on once more for all.
 */
export type Layer = 'barbs' | 'windShading' | 'otherRoutes' | 'warnings' | 'spareArea';

/** What a sailor changed for one boat. A limit that is left out is the one of the manual. */
export interface OwnLimits {
  limits: Partial<Limits>;
  avoidsNightArrival: boolean;
  motoring: Motoring | null;
}

export interface Settings extends WindChoice {
  heightUnit: HeightUnit;
  north: North;
  usesUtc: boolean;
  colors: Colors;
  layers: Record<Layer, boolean>;
  /** By the name of the boat's file. */
  ownLimits: Record<string, OwnLimits>;
  /** Off until the sailor has accepted NOAA's agreement. */
  leastDepth: LeastDepth;
  /** The date of the text that was accepted. Null for none, or for an older one. */
  acceptedAgreement: string | null;
}

export const NO_OWN_LIMITS: OwnLimits = { limits: {}, avoidsNightArrival: false, motoring: null };

/** When nauticalChartAgreement.txt was copied from NOAA. A new date asks everybody again. */
export const AGREEMENT_DATE = '2026-12-31';

export const FIRST_SETTINGS: Settings = {
  heightUnit: 'ft',
  north: 'true',
  usesUtc: false,
  colors: 'day',
  windSource: 'best',
  correctsHabits: true,
  layers: { barbs: true, windShading: true, otherRoutes: true, warnings: true, spareArea: false },
  ownLimits: {},
  leastDepth: 'off',
  acceptedAgreement: null,
};

export const STORAGE_KEY = 'weather-router-settings';

const CHOICES = {
  heightUnit: ['ft', 'm'],
  north: ['true', 'magnetic'],
  colors: ['day', 'night'],
  windSource: ['best', 'HRRR', 'RRFS', 'ECMWF', 'GFS'],
  leastDepth: ['off', '3ft', '6ft', '12ft'],
} satisfies { [Name in keyof Settings]?: Settings[Name][] };

/** Whatever is missing or unknown, as after a change of the site, gets its first setting. */
export function readSettings(text: string | null): Settings {
  const saved = readObject(text);
  const first = FIRST_SETTINGS;
  const choose = <Name extends keyof typeof CHOICES>(name: Name) =>
    (CHOICES[name] as Settings[Name][]).find((choice) => choice === saved[name]) ?? first[name];
  const layers = objectOf(saved.layers);
  const acceptedAgreement = saved.acceptedAgreement === AGREEMENT_DATE ? AGREEMENT_DATE : null;
  return {
    heightUnit: choose('heightUnit'),
    north: choose('north'),
    usesUtc: saved.usesUtc === true,
    colors: choose('colors'),
    windSource: choose('windSource'),
    correctsHabits: saved.correctsHabits !== false,
    layers: mapValues(first.layers, (isOn, name) => {
      const own = layers[name];
      return typeof own === 'boolean' ? own : isOn;
    }),
    ownLimits: mapValues(objectOf(saved.ownLimits), readOwnLimits),
    leastDepth: acceptedAgreement ? choose('leastDepth') : 'off',
    acceptedAgreement,
  };
}

/**
 * Takes over the limits from another tab, which would be lost when this one saves. The rest of the
 * settings stays, because a change of the clock alone would move the times that were typed.
 */
export function takeOwnLimits(
  settings: Settings,
  { key, newValue }: Pick<StorageEvent, 'key' | 'newValue'>,
): void {
  if (key !== STORAGE_KEY || !('ownLimits' in readObject(newValue))) return;
  const { ownLimits } = readSettings(newValue);
  // Both tabs save each change. Without this they would answer each other for ever.
  if (JSON.stringify(ownLimits) !== JSON.stringify(settings.ownLimits)) {
    settings.ownLimits = ownLimits;
  }
}

/** A browser can refuse to store anything. The settings then last until the page is closed. */
export function loadSettings(): Settings {
  try {
    return readSettings(localStorage.getItem(STORAGE_KEY));
  } catch {
    return FIRST_SETTINGS;
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // See loadSettings.
  }
}

/** A limit goes to the router, so it has to be a number that can be one. */
function readOwnLimits(saved: unknown): OwnLimits {
  const { limits, avoidsNightArrival, motoring } = objectOf(saved);
  const { belowKn, speedKn } = objectOf(motoring);
  return {
    limits: Object.fromEntries(
      LIMIT_NAMES.flatMap((name) => {
        const value = objectOf(limits)[name];
        return isAboveZero(value) ? [[name, value]] : [];
      }),
    ),
    avoidsNightArrival: avoidsNightArrival === true,
    motoring: isAboveZero(belowKn) && isAboveZero(speedKn) ? { belowKn, speedKn } : null,
  };
}

const LIMIT_NAMES = [
  'windKn',
  'gustKn',
  'waveHeightM',
  'windOnTheBowKn',
  'wavesOnTheBowM',
  'wavesFromBehindM',
] satisfies (keyof Limits)[];

function isAboveZero(value: unknown): value is number {
  return typeof value === 'number' && value > 0;
}

function readObject(text: string | null): Record<string, unknown> {
  try {
    return objectOf(JSON.parse(text ?? 'null'));
  } catch {
    return {};
  }
}

function objectOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function mapValues<Name extends string, From, To>(
  values: Record<Name, From>,
  change: (value: From, name: Name) => To,
): Record<Name, To> {
  const changed = (Object.entries(values) as [Name, From][]).map(([name, value]) => [
    name,
    change(value, name),
  ]);
  return Object.fromEntries(changed) as Record<Name, To>;
}
