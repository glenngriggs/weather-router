/** Times on the screen, in the local zone of a place or in UTC. */

import tzLookup from '@photostructure/tz-lookup';
import type { Position } from '../position';

/** Takes the place of a local zone when the user switches to UTC. */
export const UTC = 'UTC';

const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const SECONDS_PER_DAY = 86_400;

/**
 * The zone of a place, such as America/Chicago. Coasts keep theirs some 30 miles out to sea.
 * Within a few miles of a border it can be the zone of the neighbor, so always show its name.
 */
export function zoneAt({ latDeg, lonDeg }: Position): string {
  return tzLookup(latDeg, lonDeg);
}

/** "14:49" */
export function formatClock(unixS: number, zone: string): string {
  return localIso(unixS, zone).slice(11, 16);
}

/** "Sat 14:49". The zone has to stand nearby, as in the heading of a table. */
export function formatDayTime(unixS: number, zone: string): string {
  const [weekday = ''] = formatDay(unixS, zone).split(' ');
  return `${weekday} ${formatClock(unixS, zone)}`;
}

/** "Sun 12:07 EDT" */
export function formatDayTimeZone(unixS: number, zone: string): string {
  return `${formatDayTime(unixS, zone)} ${formatZone(unixS, zone)}`;
}

/**
 * The times of one column of a table. The zone stands in the heading, such as "Arrive, EST". If the
 * clocks change between two of the times, it stands in each row instead.
 */
export function timeColumn(name: string, timesUnixS: number[], zone: string) {
  const [zoneName, ...others] = new Set(timesUnixS.map((unixS) => formatZone(unixS, zone)));
  const isOneZone = others.length === 0;
  return {
    heading: isOneZone && zoneName ? `${name}, ${zoneName}` : name,
    format: (unixS: number) => (isOneZone ? formatDayTime : formatDayTimeZone)(unixS, zone),
  };
}

/** "Sat 11 Jul" */
export function formatDay(unixS: number, zone: string): string {
  // The language fixes this form: "Sat, 11 Jul 2026 14:49:00 GMT".
  const [weekday = '', day, month = ''] = new Date(localIso(unixS, zone))
    .toUTCString()
    .split(/,? /);
  return `${weekday} ${Number(day)} ${month}`;
}

/** "EDT", or "GMT+2" where American English has no short name. It changes with the season. */
export function formatZone(unixS: number, zone: string): string {
  return zoneName(toWholeMinute(unixS), zone, 'short');
}

/** "2026-07-11", which unixTimeOf reads back. */
export function isoDay(unixS: number, zone: string): string {
  return localIso(unixS, zone).slice(0, 10);
}

/** "29h07" */
export function formatDuration(durationS: number): string {
  const minutes = Math.round(durationS / SECONDS_PER_MINUTE);
  const rest = String(minutes % MINUTES_PER_HOUR).padStart(2, '0');
  return `${Math.floor(minutes / MINUTES_PER_HOUR)}h${rest}`;
}

export interface TimeRead {
  unixS: number;
  /** What to tell the user when the clocks change just then and the time had to be settled. */
  notice: string | null;
}

/**
 * Reads a day such as 2026-07-11 and a 24 hour time such as 14:49 or 1449.
 *
 * A time that is skipped when clocks go forward moves on by the length of the gap. Of a time that
 * comes twice when they go back, the first one counts. JavaScript dates do the same.
 */
export function unixTimeOf(day: string, clock: string, zone: string): TimeRead {
  const asUtcS = readAsUtc(day, clock);
  // The offsets on both sides of a change. On any other day they are the same.
  const first = asUtcS - offsetS(asUtcS - SECONDS_PER_DAY, zone);
  const second = asUtcS - offsetS(asUtcS + SECONDS_PER_DAY, zone);
  const [firstFits, secondFits] = [first, second].map(
    (unixS) => unixS + offsetS(unixS, zone) === asUtcS,
  );
  if (first === second || firstFits !== secondFits) {
    return { unixS: firstFits ? first : second, notice: null };
  }
  const [typed, used] = [
    formatClock(asUtcS, UTC),
    `${formatClock(first, zone)} ${formatZone(first, zone)}`,
  ];
  const notice = firstFits
    ? `Clocks go back on this day, and ${typed} comes twice. Using the first, ${used}.`
    : `Clocks go forward on this day, and there is no ${typed}. Using ${used}.`;
  return { unixS: first, notice };
}

/** The unix time at which clocks in UTC would show this. */
function readAsUtc(day: string, clock: string): number {
  const [, hour = '', minute = ''] = /^(\d{1,2}):?(\d\d)$/.exec(clock.trim()) ?? [];
  const unixMs = Date.parse(`${day}T${hour.padStart(2, '0')}:${minute}Z`);
  // Date.parse takes 24:00 as the next day, and 31 February as a day in March.
  if (Number.isNaN(unixMs) || !new Date(unixMs).toISOString().startsWith(day)) {
    throw new Error(`"${clock}" on ${day} is not a time. Write it like 14:30.`);
  }
  return unixMs / 1000;
}

/** Such as "2026-07-11T14:49:00.000Z", but in local time. */
function localIso(unixS: number, zone: string): string {
  const wholeS = toWholeMinute(unixS);
  return new Date((wholeS + offsetS(wholeS, zone)) * 1000).toISOString();
}

/** Rounded before anything else, so that start, finish, duration and zone name agree. */
function toWholeMinute(unixS: number): number {
  return Math.round(unixS / SECONDS_PER_MINUTE) * SECONDS_PER_MINUTE;
}

/** How far the clocks of a zone are ahead of UTC. */
function offsetS(unixS: number, zone: string): number {
  // "GMT-04:00", or only "GMT" where there is no difference.
  const [, sign, hours, minutes] =
    /([+-])(\d\d):(\d\d)/.exec(zoneName(unixS, zone, 'longOffset')) ?? [];
  const aheadS =
    (Number(hours ?? 0) * MINUTES_PER_HOUR + Number(minutes ?? 0)) * SECONDS_PER_MINUTE;
  return sign === '-' ? -aheadS : aheadS;
}

function zoneName(unixS: number, zone: string, style: 'short' | 'longOffset'): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    timeZoneName: style,
  }).formatToParts(unixS * 1000);
  return parts.find(({ type }) => type === 'timeZoneName')?.value ?? '';
}
