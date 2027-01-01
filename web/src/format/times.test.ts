import { expect, test } from 'vitest';
import {
  UTC,
  formatClock,
  formatDay,
  formatDayTime,
  formatDayTimeZone,
  formatDuration,
  formatZone,
  isoDay,
  timeColumn,
  unixTimeOf,
  zoneAt,
} from './times';

const CHICAGO = { latDeg: 41.89, lonDeg: -87.585 };
const MACKINAC = { latDeg: 45.84, lonDeg: -84.62 };
const NEWPORT = { latDeg: 41.45, lonDeg: -71.35 };
const BERMUDA = { latDeg: 32.38, lonDeg: -64.65 };

const utcS = (...date: Parameters<typeof Date.UTC>) => Date.UTC(...date) / 1000;

test('writes times as on the chosen layout', () => {
  const timeS = utcS(2026, 6, 11, 19, 49);
  expect(formatDayTime(timeS, 'America/Chicago')).toBe('Sat 14:49');
  expect(formatDay(timeS, 'America/Chicago')).toBe('Sat 11 Jul');
  expect(formatClock(utcS(2026, 6, 5, 4, 5), UTC)).toBe('04:05');
  expect(formatDay(utcS(2026, 6, 5), UTC)).toBe('Sun 5 Jul');
});

test('Chicago to Mackinac starts in one zone and ends in another', () => {
  const [startZone, finishZone] = [zoneAt(CHICAGO), zoneAt(MACKINAC)];
  const { unixS: startS } = unixTimeOf('2026-07-11', '06:00', startZone);
  const durationS = (29 * 60 + 7) * 60;
  expect(formatDayTimeZone(startS, startZone)).toBe('Sat 06:00 CDT');
  expect(formatDayTimeZone(startS + durationS, finishZone)).toBe('Sun 12:07 EDT');
  expect(formatDayTimeZone(startS + durationS, UTC)).toBe('Sun 16:07 UTC');
  expect(formatDuration(durationS)).toBe('29h07');
});

test('Newport to Bermuda gains an hour on the clock', () => {
  const [startZone, finishZone] = [zoneAt(NEWPORT), zoneAt(BERMUDA)];
  const { unixS: startS } = unixTimeOf('2026-06-19', '13:30', startZone);
  expect(formatDayTimeZone(startS, startZone)).toBe('Fri 13:30 EDT');
  expect(formatDayTimeZone(startS + 90 * 3600, finishZone)).toBe('Tue 08:30 ADT');
});

test('a passage over the end of daylight saving time keeps its true length', () => {
  const zone = zoneAt(CHICAGO);
  const { unixS: startS } = unixTimeOf('2026-10-31', '22:00', zone);
  const { unixS: finishS } = unixTimeOf('2026-11-01', '08:00', zone);
  expect(formatDuration(finishS - startS)).toBe('11h00');
  expect(formatDayTimeZone(startS, zone)).toBe('Sat 22:00 CDT');
  expect(formatDayTimeZone(finishS, zone)).toBe('Sun 08:00 CST');
});

test('moves on a time that is skipped when clocks go forward', () => {
  const { unixS, notice } = unixTimeOf('2026-03-08', '02:30', 'America/New_York');
  expect(unixS).toBe(utcS(2026, 2, 8, 7, 30));
  expect(notice).toBe('Clocks go forward on this day, and there is no 02:30. Using 03:30 EDT.');
});

test('takes the first of two times when clocks go back', () => {
  const { unixS, notice } = unixTimeOf('2026-11-01', '01:30', 'America/New_York');
  expect(unixS).toBe(utcS(2026, 10, 1, 5, 30));
  expect(notice).toBe(
    'Clocks go back on this day, and 01:30 comes twice. Using the first, 01:30 EDT.',
  );
});

test('says nothing about the hours next to a change', () => {
  const read = (day: string, clock: string) => unixTimeOf(day, clock, 'America/New_York');
  expect(read('2026-03-08', '01:59')).toEqual({ unixS: utcS(2026, 2, 8, 6, 59), notice: null });
  expect(read('2026-03-08', '03:00')).toEqual({ unixS: utcS(2026, 2, 8, 7), notice: null });
  expect(read('2026-11-01', '00:59')).toEqual({ unixS: utcS(2026, 10, 1, 4, 59), notice: null });
  expect(read('2026-11-01', '02:00')).toEqual({ unixS: utcS(2026, 10, 1, 7), notice: null });
});

test.each([
  ['America/New_York', '2026-03-07', 0],
  ['America/New_York', '2026-10-31', 2],
  // Half an hour off, and south of the equator, where the seasons are turned around.
  ['America/St_Johns', '2026-03-07', 0],
  ['America/St_Johns', '2026-10-31', 2],
  ['Australia/Sydney', '2026-04-04', 2],
  ['Australia/Sydney', '2026-10-03', 0],
])('reads back all hours in %s around the change after %s', (zone, day, hoursThatComeTwice) => {
  const { unixS: startS } = unixTimeOf(day, '00:00', zone);
  let settled = 0;
  for (let unixS = startS; unixS < startS + 3 * 24 * 3600; unixS += 3600) {
    const read = unixTimeOf(isoDay(unixS, zone), formatClock(unixS, zone), zone);
    if (read.notice) settled++;
    else expect(read.unixS).toBe(unixS);
  }
  expect(settled).toBe(hoursThatComeTwice);
});

test('reads a time without a colon and refuses what is no time', () => {
  expect(unixTimeOf('2026-07-11', '0600', UTC).unixS).toBe(utcS(2026, 6, 11, 6));
  for (const clock of ['24:00', '12:60', '6 pm', '']) {
    expect(() => unixTimeOf('2026-07-11', clock, UTC)).toThrow('is not a time');
  }
  expect(() => unixTimeOf('2026-02-31', '06:00', UTC)).toThrow('is not a time');
});

test('rounds start, finish and duration alike', () => {
  const startS = utcS(2026, 6, 11, 11);
  const durationS = 3600 + 6 * 60 + 40;
  expect(formatClock(startS + durationS, UTC)).toBe('12:07');
  expect(formatDuration(durationS)).toBe('1h07');
  expect(formatDuration(59 * 60 + 40)).toBe('1h00');
});

test('names the zone of the minute that is shown', () => {
  const zone = 'America/New_York';
  const changeS = utcS(2026, 10, 1, 6);
  expect(formatDayTimeZone(changeS - 60, zone)).toBe('Sun 01:59 EDT');
  // Already 01:00 when rounded, and that is after the clocks went back.
  expect(formatDayTimeZone(changeS - 20, zone)).toBe('Sun 01:00 EST');
  expect(formatDayTimeZone(utcS(2026, 2, 8, 6, 59, 40), zone)).toBe('Sun 03:00 EDT');
});

test('knows zones that are not whole hours from Greenwich', () => {
  const timeS = utcS(2026, 6, 11, 12);
  expect(formatDayTimeZone(timeS, 'America/St_Johns')).toBe('Sat 09:30 GMT-2:30');
  expect(formatDayTimeZone(timeS, 'Asia/Kathmandu')).toBe('Sat 17:45 GMT+5:45');
  expect(unixTimeOf('2026-07-11', '09:30', 'America/St_Johns').unixS).toBe(timeS);
});

test('knows the zone at sea near a coast', () => {
  const zones: [number, number, string][] = [
    [39.5, -73.4, 'America/New_York'],
    [42.5, -87.2, 'America/Chicago'],
    [25.5, -79.4, 'America/Nassau'],
    [38.4, -28.7, 'Atlantic/Azores'],
    [21.2, -157.9, 'Pacific/Honolulu'],
  ];
  for (const [latDeg, lonDeg, zone] of zones) expect(zoneAt({ latDeg, lonDeg })).toBe(zone);
});

test('names the hours from Greenwich far out at sea and where a zone has no short name', () => {
  const summerS = utcS(2026, 6, 11);
  expect(formatZone(summerS, zoneAt({ latDeg: 37, lonDeg: -50 }))).toBe('GMT-3');
  expect(formatZone(summerS, 'Europe/Paris')).toBe('GMT+2');
});

test('puts the zone in each row of a table if the clocks change within it', () => {
  const zone = 'America/New_York';
  const [before, after] = [utcS(2027, 2, 14, 6), utcS(2027, 2, 14, 11, 5)];
  const night = timeColumn('Time', [before, after], zone);
  expect(night.heading).toBe('Time');
  expect([before, after].map(night.format)).toEqual(['Sun 01:00 EST', 'Sun 07:05 EDT']);
  const day = timeColumn('Arrive', [after, after + 60], zone);
  expect(day.heading).toBe('Arrive, EDT');
  expect(day.format(after)).toBe('Sun 07:05');
  expect(timeColumn('Arrive', [], zone).heading).toBe('Arrive');
});
