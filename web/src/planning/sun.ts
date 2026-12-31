/**
 * Whether the sun is up. The formula is good to about 1 arc minute, which is a few seconds of
 * time. Source: US Naval Observatory, "Computing Approximate Solar Coordinates",
 * https://aa.usno.navy.mil/faq/sun_approx, with the sidereal time from
 * https://aa.usno.navy.mil/faq/GAST.
 */

import { toRadians, type Position } from '../position';

const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_DAY = 1440;
/** 1 January 2000, 12:00 UTC, from which the formula counts days. */
const EPOCH_UNIX_S = 946_728_000;
/**
 * At sunrise and sunset the middle of the sun is this high: air bends its light by 34 arc minutes
 * and its edge is 16 above the middle. Source: https://aa.usno.navy.mil/faq/RST_defs.
 */
const HORIZON_DEG = -50 / 60;

export function isNight(place: Position, unixS: number): boolean {
  return sunHeightDeg(place, unixS) < HORIZON_DEG;
}

/** To the minute. Null if the sun does not rise within a day. */
export function nextSunrise(place: Position, nightUnixS: number): number | null {
  for (let minute = 1; minute <= MINUTES_PER_DAY; minute++) {
    const unixS = nightUnixS + minute * SECONDS_PER_MINUTE;
    if (!isNight(place, unixS)) return unixS;
  }
  return null;
}

function sunHeightDeg({ latDeg, lonDeg }: Position, unixS: number): number {
  const days = (unixS - EPOCH_UNIX_S) / (MINUTES_PER_DAY * SECONDS_PER_MINUTE);
  const anomaly = toRadians(357.529 + 0.98560028 * days);
  const meanLonDeg = 280.459 + 0.98564736 * days;
  const lon = toRadians(meanLonDeg + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly));
  const tilt = toRadians(23.439 - 0.00000036 * days);
  const rightAscension = Math.atan2(Math.cos(tilt) * Math.sin(lon), Math.cos(lon));
  const declination = Math.asin(Math.sin(tilt) * Math.sin(lon));
  const greenwichDeg = 15 * (18.697374558 + 24.06570982441908 * days);
  const hourAngle = toRadians(greenwichDeg + lonDeg) - rightAscension;
  const lat = toRadians(latDeg);
  const sine =
    Math.sin(lat) * Math.sin(declination) +
    Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle);
  return (Math.asin(sine) * 180) / Math.PI;
}
