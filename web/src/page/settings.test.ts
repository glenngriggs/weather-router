import { expect, test } from 'vitest';
import { FIRST_SETTINGS, readSettings, type Settings } from './settings';

test('reads back what was saved', () => {
  const saved: Settings = {
    ...FIRST_SETTINGS,
    heightUnit: 'm',
    colors: 'night',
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
  ['another version', JSON.stringify({ ...FIRST_SETTINGS, layers: { barbs: true } })],
  [
    'a limit that is no limit',
    JSON.stringify({
      ...FIRST_SETTINGS,
      ownLimits: { 'f-27': { limits: { windKn: -1 }, avoidsNightArrival: false, motoring: null } },
    }),
  ],
])('starts afresh with %s', (_, text) => {
  expect(readSettings(text)).toEqual(FIRST_SETTINGS);
});
