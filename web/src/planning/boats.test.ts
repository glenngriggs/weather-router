import { expect, test } from 'vitest';
import type { Limits } from '../engine/engine';
import first367 from '../../../boats/specs/first-36.7.json';
import f31r from '../../../boats/specs/f-31r.json';
import j109 from '../../../boats/specs/j-109.json';
import { missingLimits, performanceOf, startingLimits, type RaceCheck } from './boats';

test('takes the limits of the manual with their source, and says where there are none', () => {
  const { windKn, gustKn, waveHeightM } = startingLimits(f31r);
  expect(windKn.value).toBe(25);
  expect(gustKn.value).toBe(35);
  expect(gustKn.source).toContain('Corsair Sailing Manual');
  expect(waveHeightM).toEqual({
    value: null,
    why: 'The manual gives no wave limit for a passage.',
    source: null,
  });
  const { windKn: wind, gustKn: gusts } = startingLimits(j109);
  expect(wind.value).toBe(22);
  expect(wind.source).toContain('j109_manual');
  expect(gusts.value).toBeNull();
  for (const limit of Object.values(startingLimits(first367))) expect(limit.value).toBeNull();
});

test('names the limits that each kind of trip still needs', () => {
  const limits = { windKn: 25, gustKn: null, waveHeightM: null } as Limits;
  expect(missingLimits(limits, 'passage')).toEqual(['gustKn', 'waveHeightM']);
  expect(missingLimits(limits, 'departure')).toEqual(['gustKn']);
  expect(missingLimits(limits, 'daySail')).toEqual(['gustKn']);
  expect(missingLimits({ ...limits, windKn: null }, 'race')).toEqual([]);
});

test('takes the factor of the mode and says when it is a guess', () => {
  const check: RaceCheck = {
    grade: null,
    error: null,
    races: [],
    performance: { race: 0.95, passage: 0.85, day_sail: 0.8 },
    performance_is_guessed: true,
  };
  expect(performanceOf(check, 'race')).toEqual({ factor: 0.95, isGuessed: true });
  expect(performanceOf(check, 'departure').factor).toBe(0.85);
  expect(performanceOf(check, 'daySail').factor).toBe(0.8);
});
