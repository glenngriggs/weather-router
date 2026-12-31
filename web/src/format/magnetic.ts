/** The World Magnetic Model: how far a compass points away from true north. */

import { toRadians, type Position } from '../position';
// Unchanged from NOAA NCEI, so that the next edition only has to be dropped in its place.
import coefficientFile from './WMM2025.COF?raw';

/** Nanotesla toward true north, east and down. */
export interface MagneticField {
  northNt: number;
  eastNt: number;
  downNt: number;
}

/** One line of the file: the strength of one wave of the field, and its change per year. */
interface Coefficient {
  degree: number;
  order: number;
  g: number;
  h: number;
  gPerYear: number;
  hPerYear: number;
}

/** Every edition is made for five years. */
const YEARS_VALID = 5;
/** The sphere that the model is written for, from the WMM2025 technical report. */
const MODEL_RADIUS_KM = 6371.2;
/** The WGS 84 ellipsoid. */
const EQUATOR_RADIUS_KM = 6378.137;
const FLATTENING = 1 / 298.257223563;

const { firstYear, coefficients, highestDegree } = readCoefficients(coefficientFile);

/** Degrees that magnetic north lies east of true north. West is negative. */
export function declinationDeg(place: Position, unixS: number): number {
  const year = decimalYear(unixS);
  if (year < firstYear || year >= firstYear + YEARS_VALID) {
    throw new Error(
      `The magnetic model is only good from ${firstYear} to ${firstYear + YEARS_VALID - 1}. ` +
        'Use true headings.',
    );
  }
  const { northNt, eastNt } = magneticField(place, 0, year);
  return toDegrees(Math.atan2(eastNt, northNt));
}

/**
 * The formulas are in chapter 1 of the technical report, doi.org/10.25923/prbc-s316. The height
 * is above the ellipsoid. At a pole, north is taken along the meridian of the given longitude.
 */
export function magneticField(place: Position, heightKm: number, year: number): MagneticField {
  const { latitude, radiusKm } = toSphere(place.latDeg, heightKm);
  const longitude = toRadians(place.lonDeg);
  const cosLat = Math.cos(latitude);
  // The slope of each wave needs the wave one degree higher.
  const waves = legendre(latitude, highestDegree + 1);
  const wave = (degree: number, order: number) => waves[degree]?.[order] ?? 0;

  let [north, east, down] = [0, 0, 0];
  for (const { degree: n, order: m, g, h, gPerYear, hPerYear } of coefficients) {
    const years = year - firstYear;
    const [gNow, hNow] = [g + years * gPerYear, h + years * hPerYear];
    const [cos, sin] = [Math.cos(m * longitude), Math.sin(m * longitude)];
    const fading = (MODEL_RADIUS_KM / radiusKm) ** (n + 2);
    const along = fading * (gNow * cos + hNow * sin);
    const slope =
      (n + 1) * Math.tan(latitude) * wave(n, m) -
      (Math.sqrt((n + 1) ** 2 - m ** 2) / cosLat) * wave(n + 1, m);
    north -= along * slope;
    east += (fading * m * (gNow * sin - hNow * cos) * wave(n, m)) / cosLat;
    down -= (n + 1) * along * wave(n, m);
  }

  // Down on the sphere is not quite down on the ellipsoid.
  const tilt = latitude - toRadians(place.latDeg);
  return {
    northNt: north * Math.cos(tilt) - down * Math.sin(tilt),
    eastNt: east,
    downNt: north * Math.sin(tilt) + down * Math.cos(tilt),
  };
}

/** Latitude and distance as seen from the middle of the earth. */
function toSphere(latDeg: number, heightKm: number): { latitude: number; radiusKm: number } {
  const geodetic = toRadians(latDeg);
  const squash = FLATTENING * (2 - FLATTENING);
  const curveKm = EQUATOR_RADIUS_KM / Math.sqrt(1 - squash * Math.sin(geodetic) ** 2);
  const outKm = (curveKm + heightKm) * Math.cos(geodetic);
  const upKm = (curveKm * (1 - squash) + heightKm) * Math.sin(geodetic);
  return { latitude: Math.atan2(upKm, outKm), radiusKm: Math.hypot(outKm, upKm) };
}

/** Legendre functions of the sine of the latitude, by degree and order, Schmidt normalized. */
function legendre(latitude: number, highest: number): number[][] {
  const [sinLat, cosLat] = [Math.sin(latitude), Math.cos(latitude)];
  const waves = [[1]];
  for (let n = 1; n <= highest; n++) {
    const [oneLower = [], twoLower = []] = [waves[n - 1], waves[n - 2]];
    const row = Array.from({ length: n }, (_, m) => {
      const fromLower = (2 * n - 1) * sinLat * (oneLower[m] ?? 0);
      const fromLowest = Math.sqrt(Math.max(0, (n - 1) ** 2 - m ** 2)) * (twoLower[m] ?? 0);
      return (fromLower - fromLowest) / Math.sqrt(n ** 2 - m ** 2);
    });
    const last = cosLat * (oneLower[n - 1] ?? 0) * (n === 1 ? 1 : Math.sqrt(1 - 1 / (2 * n)));
    waves.push([...row, last]);
  }
  return waves;
}

/** The first line holds the year, and lines of nines end the file. */
function readCoefficients(file: string) {
  const rows = file.split('\n').map((line) => line.trim().split(/\s+/).map(Number));
  const lines: Coefficient[] = rows
    .slice(1)
    .filter((row) => row.length === 6)
    .map(([degree = 0, order = 0, g = 0, h = 0, gPerYear = 0, hPerYear = 0]) => {
      return { degree, order, g, h, gPerYear, hPerYear };
    });
  return {
    firstYear: rows[0]?.[0] ?? NaN,
    coefficients: lines,
    highestDegree: Math.max(...lines.map(({ degree }) => degree)),
  };
}

function decimalYear(unixS: number): number {
  const year = new Date(unixS * 1000).getUTCFullYear();
  const [startS, endS] = [Date.UTC(year, 0) / 1000, Date.UTC(year + 1, 0) / 1000];
  return year + (unixS - startS) / (endS - startS);
}

function toDegrees(radians: number): number {
  return (radians * 180) / Math.PI;
}
