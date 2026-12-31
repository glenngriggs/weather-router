import { afterEach, expect, test, vi } from 'vitest';
import { loadObservations } from './observations';

afterEach(() => vi.unstubAllGlobals());

const LAKES = { newest_data_unix_s: null, problem: null, areas: {} };

function serve(observations: object) {
  vi.stubGlobal('fetch', (url: string) =>
    Promise.resolve(
      url.endsWith('status.json')
        ? Response.json({ observations, lake_waves: LAKES })
        : Response.json({ first_hour_unix_s: 0, stations: [] }),
    ),
  );
}

test('passes on what the job says about the measured wind', async () => {
  serve({ newest_data_unix_s: 0, problem: '3 of 48 files could not be read' });
  expect((await loadObservations()).notices).toEqual([
    'The measured wind has gaps or is old: 3 of 48 files could not be read.',
  ]);
  serve({ newest_data_unix_s: 0, problem: null });
  expect((await loadObservations()).notices).toEqual([]);
});

test('says why there is no measured wind', async () => {
  serve({ newest_data_unix_s: null, problem: 'NDBC is down' });
  await expect(loadObservations()).rejects.toThrow('There is no measured wind now: NDBC is down.');
});
