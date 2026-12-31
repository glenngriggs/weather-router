import { expect, test } from 'vitest';
import type { Limits } from '../engine/engine';
import f31r from '../../../boats/specs/f-31r.json';
import j109 from '../../../boats/specs/j-109.json';
import { missingPassageLimits, performanceOf, startingLimits, type RaceCheck } from './boats';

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
  expect(startingLimits(j109).windKn.value).toBeNull();
});

test('names the limits that Passage still needs', () => {
  const limits = { windKn: 25, gustKn: null, waveHeightM: null } as Limits;
  expect(missingPassageLimits(limits)).toEqual(['gustKn', 'waveHeightM']);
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
