import { expect, test } from 'vitest';
import type { Limits } from '../engine/engine';
import { describeDarkReturn, describeUncheckedGusts } from './areas';

const NEWPORT = { latDeg: 41.45, lonDeg: -71.35 };
const course = { start: NEWPORT, marks: [], finish: NEWPORT };
const backAt = (time: string) => ({ latestFinishUnixS: Date.parse(time) / 1000 });

test('says that a day sail ends in the dark if the sailor asked for daylight', () => {
  const asked = { avoidsNightArrival: true, course };
  expect(describeDarkReturn(asked, backAt('2027-01-01T20:00-05:00'))).toEqual([
    'The time to be back is in the dark, and you asked to arrive in daylight only.',
  ]);
  expect(describeDarkReturn(asked, backAt('2027-01-01T15:00-05:00'))).toEqual([]);
  const notAsked = { avoidsNightArrival: false, course };
  expect(describeDarkReturn(notAsked, backAt('2027-01-01T20:00-05:00'))).toEqual([]);
});

test('says that the gust limit was not checked if the model has no gusts', () => {
  const limits = { gustKn: 30 } as Limits;
  expect(describeUncheckedGusts({ limits, windSource: 'GFS' })).toEqual([
    'Your limit for gusts was not checked, because GFS has no gusts here.',
  ]);
  expect(describeUncheckedGusts({ limits, windSource: 'best' })).toEqual([]);
  expect(describeUncheckedGusts({ limits: { gustKn: null } as Limits, windSource: 'GFS' })).toEqual(
    [],
  );
});
