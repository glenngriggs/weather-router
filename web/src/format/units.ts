/** Numbers with their unit. How far each one is rounded is decided here and nowhere else. */

/** For waves. Speeds are always in knots and distances in nautical miles. */
export type HeightUnit = 'ft' | 'm';

/** Exact, by definition of the international foot. */
export const METERS_PER_FOOT = 0.3048;

/** From here on, a tenth of a mile no longer matters. */
const WHOLE_MILES_FROM = 10;

/** Whole knots, for wind and gusts. No forecast is better than that. */
export function formatWind(speedKn: number): string {
  return `${Math.round(speedKn)} kn`;
}

/** With tenths if it has any, so that a limit never reads as more than it is. */
export function formatWindLimit(speedKn: number): string {
  return `${Number(speedKn.toFixed(1))} kn`;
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
