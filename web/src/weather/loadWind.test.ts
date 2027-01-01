import { beforeEach, expect, test, vi } from 'vitest';
import { loadWind } from './bestWind';
import { HRRR } from './openMeteoModels';
import { countValues, findCompleteRuns, readModelFile } from './openMeteoReader';

vi.mock('./openMeteoReader');

const HOUR_S = 3600;
const SPAN = { fromUnixS: 0, untilUnixS: 24 * HOUR_S };
const LAKE_MICHIGAN = { southDeg: 41, westDeg: -88, northDeg: 46, eastDeg: -84 };
const RAISED = expect.stringContaining('gust of one moment') as string;
const DOWN = 'Could not reach the weather server.';

/** Every model has a run, but for those that are named. */
function serveAllBut(...missing: string[]) {
  vi.mocked(findCompleteRuns).mockImplementation((model) =>
    missing.includes(model.name)
      ? Promise.reject(new Error(DOWN))
      : Promise.resolve({
          runs: [
            {
              model,
              timeUnixS: 0,
              validTimesUnixS: [0, 48 * HOUR_S],
              folder: '',
              files: new Map(),
            },
          ],
          notices: [],
        }),
  );
}

beforeEach(() => {
  vi.mocked(countValues).mockReturnValue(1);
  vi.mocked(readModelFile).mockResolvedValue(new Uint8Array([1]));
});

const load = (correctsHabits = true) =>
  loadWind({ windSource: 'best', correctsHabits }, LAKE_MICHIGAN, SPAN, 0);

test('names a model that is missing, and says whose wind is used instead', async () => {
  serveAllBut('HRRR');
  const { runs, notices } = await load();
  expect(runs.map(({ model }) => model)).toEqual(['RRFS', 'ECMWF']);
  expect(notices).toEqual([
    RAISED,
    `HRRR could not be loaded. ${DOWN}`,
    'The wind comes from RRFS and ECMWF instead.',
  ]);
});

test('names each of two that are missing', async () => {
  serveAllBut('RRFS', 'ECMWF');
  expect((await load()).notices).toEqual([
    RAISED,
    `RRFS could not be loaded. ${DOWN}`,
    `ECMWF could not be loaded. ${DOWN}`,
    'The wind comes from HRRR instead.',
  ]);
});

test('only tells of the gusts when all are there, and names the last one when none is', async () => {
  serveAllBut();
  expect((await load()).notices).toEqual([RAISED]);
  serveAllBut('HRRR', 'RRFS', 'ECMWF');
  await expect(load()).rejects.toThrow(`ECMWF could not be loaded. ${DOWN}`);
});

test('only corrects HRRR, and only if it is asked to', async () => {
  serveAllBut();
  const corrected = async (correctsHabits: boolean) => {
    vi.mocked(readModelFile).mockClear();
    await load(correctsHabits);
    return vi
      .mocked(readModelFile)
      .mock.calls.flatMap(([{ model }]) => (model.correctsHabits ? [model.name] : []));
  };
  expect(await corrected(true)).toEqual(['HRRR']);
  expect(await corrected(false)).toEqual([]);
  // The backtest and the check against buoys take the model as it is.
  expect(HRRR.correctsHabits).toBeUndefined();
});
