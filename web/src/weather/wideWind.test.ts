import { beforeEach, expect, test, vi } from 'vitest';
import { HOUR_S, makeWind } from '../planning/testFiles/testWorld';
import type { LoadedWind } from './bestWind';
import { countValues, findCompleteRuns, readModelFile } from './openMeteoReader';
import { loadWideWind, wideBox } from './wideWind';

vi.mock('./openMeteoReader');

const RUN = Date.parse('2026-03-20T00:00Z') / 1000;
const BOX = { southDeg: -2, westDeg: -3, northDeg: 2, eastDeg: 5 };
const REQUEST = {
  source: 'best' as const,
  box: BOX,
  span: { fromUnixS: RUN + 2 * HOUR_S, untilUnixS: RUN + 9 * HOUR_S },
  runs: [{ model: 'ECMWF', timeUnixS: RUN }] as LoadedWind['runs'],
  nowUnixS: RUN + 24 * HOUR_S,
};

beforeEach(async () => {
  vi.mocked(findCompleteRuns).mockReset();
  vi.mocked(findCompleteRuns).mockImplementation((model, _, timeUnixS) =>
    Promise.resolve({
      runs: [
        {
          model,
          timeUnixS,
          validTimesUnixS: [timeUnixS, timeUnixS + 48 * HOUR_S],
          folder: '',
          files: new Map(),
        },
      ],
      notices: [],
    }),
  );
  vi.mocked(countValues).mockReturnValue(1);
  const file = await makeWind(RUN, () => ({ speedKn: 20, fromDeg: 90 }));
  vi.mocked(readModelFile).mockReset().mockResolvedValue(file);
});

test('takes the run that the route was made with, and leaves the gusts out', async () => {
  const grid = await loadWideWind(REQUEST);
  expect(grid).toMatchObject({ latStepDeg: 0.25, lonStepDeg: 0.25, everyS: 3 * HOUR_S });
  expect(grid?.speedsKn[0]).toBeCloseTo(20, 1);
  expect(vi.mocked(findCompleteRuns).mock.calls[0]?.[2]).toBe(RUN);
  const [run, , hours] = vi.mocked(readModelFile).mock.calls[0] ?? [];
  expect(run?.model).toMatchObject({ name: 'ECMWF' });
  expect(run?.model.gust).toBeUndefined();
  expect(hours).toEqual({ firstHour: 2, lastHour: 9 });
});

test('loads nothing if that is too much for a chart', async () => {
  vi.mocked(countValues).mockReturnValue(1e9);
  expect(await loadWideWind(REQUEST)).toBeNull();
  expect(readModelFile).not.toHaveBeenCalled();
});

test('loads some more on every side, over the date line too', () => {
  const box = { southDeg: 10, westDeg: 175, northDeg: 20, eastDeg: -175 };
  expect(wideBox(box)).toEqual({ southDeg: 7, westDeg: 172, northDeg: 23, eastDeg: 188 });
});
