import { expect, test } from 'vitest';
import { dayChoices, shareOfSlider, stepCount, ticksOf } from './timeScale';

const utcS = (text: string) => Date.parse(text) / 1000;
const CHICAGO = 'America/Chicago';

test('labels full hours of the local clock, with the day at midnight', () => {
  const span = { fromUnixS: utcS('2026-07-11T11:00Z'), untilUnixS: utcS('2026-07-12T16:07Z') };
  const ticks = ticksOf(span, CHICAGO, 12);
  expect(ticks.map(({ text }) => text)).toEqual([
    'Sat 06',
    '09',
    '12',
    '15',
    '18',
    '21',
    'Sun',
    '03',
    '06',
    '09',
  ]);
  expect(ticks[2]?.share).toBeCloseTo(24 / stepCount(29.12 * 3600));
  expect(ticks.filter(({ isDay }) => isDay)).toHaveLength(2);
});

test('writes the minutes of the start and leaves out a label that would touch it', () => {
  const span = { fromUnixS: utcS('2026-07-11T11:40Z'), untilUnixS: utcS('2026-07-11T18:00Z') };
  expect(ticksOf(span, CHICAGO, 10).map(({ text }) => text)).toEqual([
    'Sat 06:40',
    '08',
    '09',
    '10',
    '11',
    '12',
  ]);
});

test('labels every second day of a long passage, over a clock change too', () => {
  const span = { fromUnixS: utcS('2026-10-30T12:00Z'), untilUnixS: utcS('2026-11-12T12:00Z') };
  expect(ticksOf(span, CHICAGO, 8).map(({ text }) => text)).toEqual([
    'Fri 07',
    'Sun',
    'Tue',
    'Thu',
    'Sat',
    'Mon',
    'Wed',
  ]);
});

test('has a last step for the rest of the time', () => {
  expect(stepCount(3600)).toBe(4);
  expect(stepCount(3601)).toBe(5);
});

test('puts a time where the slider has it, also in the short last step', () => {
  const span = { fromUnixS: 0, untilUnixS: 2000 };
  expect([0, 900, 1800, 1900, 2000].map((unixS) => shareOfSlider(span, unixS) * 3)).toEqual([
    0, 1, 2, 2.5, 3,
  ]);
});

test('lists days of the calendar at the start, not in UTC', () => {
  const days = dayChoices(utcS('2027-01-01T02:00Z'), CHICAGO, 2);
  expect(days).toEqual([
    { day: '2026-12-31', label: 'Thu 31 Dec' },
    { day: '2027-01-01', label: 'Fri 1 Jan' },
  ]);
});
