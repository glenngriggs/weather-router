/** Numbers with their unit. How far each one is rounded is decided here and nowhere else. */

/** For waves and depth. Speeds are always in knots and distances in nautical miles. */
export type HeightUnit = 'ft' | 'm';

/** Exact, by definition of the international foot. */
export const METERS_PER_FOOT = 0.3048;

/** From here on, a tenth of a mile no longer matters. */
const WHOLE_MILES_FROM = 10;

/** Without it, 12 feet stored in meters could come back as 11. */
const DIVISION_ERROR = 1e-6;

/** Whole knots, for wind and gusts. No forecast is better than that. */
export function formatWind(speedKn: number): string {
  return `${Math.round(speedKn)} kn`;
}

/** Tenths of a knot, for the boat and the current. */
export function formatSpeed(speedKn: number): string {
  return `${speedKn.toFixed(1)} kn`;
}

/** Whole miles, and tenths below 10 miles. */
export function formatDistance(distanceNm: number): string {
  const tenths = distanceNm.toFixed(1);
  return `${Number(tenths) < WHOLE_MILES_FROM ? tenths : Math.round(distanceNm)} nm`;
}

/** Tenths, to the nearest. */
export function formatWaves(heightM: number, unit: HeightUnit): string {
  return `${(unit === 'ft' ? heightM / METERS_PER_FOOT : heightM).toFixed(1)} ${unit}`;
}

/**
 * The depth of the water in whole feet or tenths of a meter, rounded down, so that it never shows
 * more water than there is. Never use it for a draft: the boat would seem to need less water.
 */
export function formatDepth(depthM: number, unit: HeightUnit): string {
  return unit === 'ft'
    ? `${Math.floor(depthM / METERS_PER_FOOT + DIVISION_ERROR)} ft`
    : `${(Math.floor(depthM * 10) / 10).toFixed(1)} m`;
}
