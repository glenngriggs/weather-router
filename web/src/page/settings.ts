/** What the sailor has set for good. It stays in this browser and goes nowhere else. */

import type { Limits, Motoring } from '../engine/engine';
import type { North } from '../format/headings';
import type { HeightUnit } from '../format/units';
import type { WindSource } from '../weather/bestWind';

export type Colors = 'day' | 'night';
export type Layer = 'barbs' | 'shading' | 'otherRoutes' | 'warnings' | 'spareArea';

/** What a sailor changed for one boat. A limit that is left out is the one of the manual. */
export interface OwnLimits {
  limits: Partial<Limits>;
  avoidsNightArrival: boolean;
  motoring: Motoring | null;
}

export interface Settings {
  heightUnit: HeightUnit;
  north: North;
  usesUtc: boolean;
  colors: Colors;
  windSource: WindSource;
  layers: Record<Layer, boolean>;
  /** By the name of the boat's file. */
  ownLimits: Record<string, OwnLimits>;
}

export const NO_OWN_LIMITS: OwnLimits = { limits: {}, avoidsNightArrival: false, motoring: null };

export const FIRST_SETTINGS: Settings = {
  heightUnit: 'ft',
  north: 'true',
  usesUtc: false,
  colors: 'day',
  windSource: 'best',
  layers: { barbs: true, shading: false, otherRoutes: true, warnings: true, spareArea: false },
  ownLimits: {},
};

const STORAGE_KEY = 'weather-router-settings';

/** Settings of an older version of the site, or none at all, fall back to the first ones. */
export function readSettings(text: string | null): Settings {
  let saved: unknown;
  try {
    saved = JSON.parse(text ?? 'null');
  } catch {
    return FIRST_SETTINGS;
  }
  return hasSameShape(saved, FIRST_SETTINGS) && areOwnLimits(saved.ownLimits)
    ? saved
    : FIRST_SETTINGS;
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

/** Every part of the example is there and of the same type. */
function hasSameShape<Shape extends object>(value: unknown, example: Shape): value is Shape {
  if (typeof value !== 'object' || value === null) return false;
  return Object.entries(example).every(([name, part]: [string, unknown]) => {
    const own = (value as Record<string, unknown>)[name];
    return typeof part === 'object' && part !== null
      ? hasSameShape(own, part)
      : typeof own === typeof part;
  });
}

/** A limit from storage goes to the router, so it has to be a number that can be one. */
function areOwnLimits(saved: Record<string, unknown>): boolean {
  return Object.values(saved).every((own) => {
    if (!hasSameShape(own, { limits: {}, avoidsNightArrival: false })) return false;
    const { motoring } = own as Partial<OwnLimits>;
    return [own.limits, motoring ?? {}].every((numbers) =>
      Object.values(numbers).every((value) => typeof value === 'number' && value > 0),
    );
  });
}
