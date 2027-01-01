import { afterEach, expect, test, vi } from 'vitest';
import { loadWind, longestRun, waitForAll } from './bestWind';
import { FakeBucket } from './testFiles/fakeBucket';

afterEach(() => vi.unstubAllGlobals());

const HOUR_S = 3600;

function run(startHour: number, hours: number) {
  const timeUnixS = startHour * HOUR_S;
  return { timeUnixS, validTimesUnixS: [timeUnixS, timeUnixS + hours * HOUR_S] };
}

function span(fromHour: number, untilHour: number) {
  return { fromUnixS: fromHour * HOUR_S, untilUnixS: untilHour * HOUR_S };
}

test('takes an older run if the newest one stops too early', () => {
  const [newest, older] = [run(15, 18), run(12, 48)];
  expect(longestRun([newest, older], span(16, 50))).toBe(older);
});

test('takes the newest run if both cover the passage', () => {
  const [newest, older] = [run(15, 18), run(12, 48)];
  expect(longestRun([newest, older], span(16, 30))).toBe(newest);
});

test('finds nothing if every run has ended before the start', () => {
  expect(longestRun([run(15, 18), run(12, 18)], span(40, 50))).toBeNull();
});

test('gives the reason of the last resort when no model has a run', async () => {
  vi.stubGlobal('fetch', new FakeBucket().fetch);
  const lakeMichigan = { southDeg: 41, westDeg: -88, northDeg: 46, eastDeg: -84 };
  const loading = loadWind(
    { windSource: 'best', correctsHabits: true },
    lakeMichigan,
    span(0, 48),
    0,
  );
  await expect(loading).rejects.toThrow('There is no complete ECMWF run');
});

test('goes on when one source fails, and keeps its reason', async () => {
  const loads = [Promise.reject(new Error('RRFS is not there.')), Promise.resolve('HRRR')];
  expect(await waitForAll(loads)).toEqual({ done: ['HRRR'], failures: ['RRFS is not there.'] });
});
