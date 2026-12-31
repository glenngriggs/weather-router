import { afterEach, expect, test, vi } from 'vitest';
import { FakeBucket } from '../weather/testFiles/fakeBucket';
import { loadWaves } from './waves';

afterEach(() => vi.unstubAllGlobals());

test('never lets missing waves pass for flat water without a word', async () => {
  vi.stubGlobal('fetch', new FakeBucket().fetch);
  const lakeMichigan = { southDeg: 41, westDeg: -88, northDeg: 46, eastDeg: -84 };
  const { files, notices } = await loadWaves(lakeMichigan, 0, 3600);
  expect(files).toEqual([]);
  expect(notices).toEqual([
    'There is no complete ECMWF waves run from the last 7 days.',
    'There are no waves for this area at that time. The route is worked out for flat water.',
  ]);
});
