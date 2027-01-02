import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  AGREEMENT_DATE,
  FIRST_SETTINGS,
  STORAGE_KEY,
  readSettings,
  takeOwnLimits,
  type Settings,
} from './settings';

test('reads back what was saved', () => {
  const saved: Settings = {
    ...FIRST_SETTINGS,
    heightUnit: 'm',
    colors: 'night',
    correctsHabits: false,
    ownLimits: {
      'f-27': {
        limits: { waveHeightM: 2 },
        avoidsNightArrival: true,
        motoring: { belowKn: 3, speedKn: 5 },
      },
    },
  };
  expect(readSettings(JSON.stringify(saved))).toEqual(saved);
});

test.each([
  ['nothing', null],
  ['broken text', '{'],
  ['something else', '[3]'],
])('starts afresh with %s', (_, text) => {
  expect(readSettings(text)).toEqual(FIRST_SETTINGS);
});

const OWN = { limits: { windKn: 15 }, avoidsNightArrival: true, motoring: null };

test('fills in what another version did not save, and never loses a limit', () => {
  const saved = {
    heightUnit: 'm',
    windSource: 'NAM',
    layers: { barbs: false, old: true },
    ownLimits: { 'f-27': OWN, 'f-28': { limits: { waveHeightM: 1, old: 2 } } },
  };
  expect(readSettings(JSON.stringify(saved))).toEqual({
    ...FIRST_SETTINGS,
    heightUnit: 'm',
    layers: { ...FIRST_SETTINGS.layers, barbs: false },
    ownLimits: {
      'f-27': OWN,
      'f-28': { limits: { waveHeightM: 1 }, avoidsNightArrival: false, motoring: null },
    },
  });
});

test('shades the wind once for everybody who came before, and then as the sailor wants', () => {
  const layers = { barbs: false, shading: false, otherRoutes: true };
  const first = readSettings(JSON.stringify({ layers }));
  expect(first.layers).toEqual({ ...FIRST_SETTINGS.layers, barbs: false, windShading: true });
  const switchedOff = { ...first, layers: { ...first.layers, windShading: false } };
  expect(readSettings(JSON.stringify(switchedOff)).layers.windShading).toBe(false);
});

test('takes no limit that is no limit, but the others of that boat', () => {
  const limits = { windKn: -1, gustKn: '30', waveHeightM: 2 };
  const ownLimits = { 'f-27': { ...OWN, limits, motoring: { belowKn: 3 } } };
  expect(readSettings(JSON.stringify({ ownLimits })).ownLimits).toEqual({
    'f-27': { ...OWN, limits: { waveHeightM: 2 } },
  });
});

test('keeps the depth off until the agreement is accepted', () => {
  const read = (saved: object) => readSettings(JSON.stringify(saved));
  expect(read({ heightUnit: 'm' })).toMatchObject({
    leastDepth: 'off',
    acceptedAgreement: null,
  });
  expect(read({ leastDepth: '6ft' }).leastDepth).toBe('off');
  const accepted = { leastDepth: '12ft', acceptedAgreement: AGREEMENT_DATE };
  expect(read(accepted)).toMatchObject(accepted);
  expect(read({ ...accepted, leastDepth: '3ft' }).leastDepth).toBe('3ft');
  expect(read({ ...accepted, leastDepth: '9ft' }).leastDepth).toBe('off');
  // NOAA has changed its words since then.
  expect(read({ ...accepted, acceptedAgreement: '2020-01-01' })).toMatchObject({
    leastDepth: 'off',
    acceptedAgreement: null,
  });
});

test('a new text of the agreement has a new date, so that everybody is asked again', () => {
  const text = readFileSync(new URL('nauticalChartAgreement.txt', import.meta.url));
  const hash = createHash('sha256').update(text).digest('hex').slice(0, 12);
  expect([AGREEMENT_DATE, hash]).toEqual(['2026-12-31', 'f86f34f62aa7']);
});

test('takes over the limits that another tab has saved, and nothing else', () => {
  const settings = structuredClone(FIRST_SETTINGS);
  const other = { ...FIRST_SETTINGS, usesUtc: true, ownLimits: { 'f-27': OWN } };
  takeOwnLimits(settings, { key: 'something else', newValue: JSON.stringify(other) });
  takeOwnLimits(settings, { key: STORAGE_KEY, newValue: null });
  takeOwnLimits(settings, { key: STORAGE_KEY, newValue: '{' });
  expect(settings).toEqual(FIRST_SETTINGS);
  takeOwnLimits(settings, { key: STORAGE_KEY, newValue: JSON.stringify(other) });
  expect(settings).toEqual({ ...FIRST_SETTINGS, ownLimits: { 'f-27': OWN } });
  // A new object would be saved again, and the two tabs would answer each other for ever.
  const before = settings.ownLimits;
  takeOwnLimits(settings, { key: STORAGE_KEY, newValue: JSON.stringify(other) });
  expect(settings.ownLimits).toBe(before);
});
