import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RoutePoint } from '../geometry';
import { readAtPlaces, type PointValues } from '../weather/pointReader';
import { FakeBucket } from '../weather/testFiles/fakeBucket';
import { loadThunderstormChances } from './thunderstorms';

vi.mock('../weather/pointReader');

const HOUR_S = 3600;
const RUN = Date.parse('2026-12-30T12:00Z') / 1000;
const FOLDER = 'data_run/ncep_nbm_conus/2026/12/30/';

let bucket: FakeBucket;
beforeEach(() => {
  bucket = new FakeBucket();
  vi.stubGlobal('fetch', bucket.fetch);
});
afterEach(() => vi.unstubAllGlobals());

const upload = (run: string, ...names: string[]) => {
  for (const name of names) bucket.upload(`${FOLDER}${run}/${name}`, 'content');
};
const answerWith = (values: PointValues) => {
  vi.mocked(readAtPlaces).mockResolvedValue(values);
};
/** Three places 1 mile apart, at these hours after the start of the run. */
const routeAt = (...hours: number[]): RoutePoint[] =>
  hours.map((hour, i) => ({ latDeg: 40 + i / 60, lonDeg: -70, timeUnixS: RUN + hour * HOUR_S }));

it('takes the span of hours in which the boat is there', async () => {
  upload('1200Z', 'thunderstorm_probability.om', 'meta.json');
  const timesUnixS = [1, 2, 5].map((hour) => RUN + hour * HOUR_S);
  answerWith({
    timesUnixS,
    places: Array(3).fill(new Float32Array([10, 20, 30])) as Float32Array[],
  });
  const chances = await loadThunderstormChances(routeAt(0.5, 2, 2.5), RUN + HOUR_S);
  expect(chances).toMatchObject({
    state: 'complete',
    found: [
      { percent: 10, fromUnixS: RUN, untilUnixS: RUN + HOUR_S },
      { percent: 20, fromUnixS: RUN + HOUR_S, untilUnixS: RUN + 2 * HOUR_S },
      { percent: 30, fromUnixS: RUN + 2 * HOUR_S, untilUnixS: RUN + 5 * HOUR_S },
    ],
  });
});

it('names the parts outside the model and after its end', async () => {
  upload('1200Z', 'thunderstorm_probability.om', 'meta.json');
  answerWith({
    timesUnixS: [RUN + HOUR_S],
    places: [null, new Float32Array([10]), new Float32Array([10])],
  });
  const route = routeAt(0.5, 1, 9);
  const chances = await loadThunderstormChances(route, RUN + HOUR_S);
  expect(chances).toMatchObject({
    state: 'incomplete',
    foundSoFar: [{ percent: 10 }],
    gaps: [{ stretch: { from: route[2] } }, { stretch: { from: route[0], until: route[0] } }],
  });
});

it('passes over a run that is still being uploaded, and says when the last one is old', async () => {
  upload('0000Z', 'thunderstorm_probability.om', 'meta.json');
  upload('1200Z', 'thunderstorm_probability.om');
  answerWith({ timesUnixS: [RUN + 99 * HOUR_S], places: [new Float32Array([0])] });
  const chances = await loadThunderstormChances(routeAt(3), RUN + 2 * HOUR_S);
  const midnight = RUN - 12 * HOUR_S;
  expect(chances).toMatchObject({
    state: 'incomplete',
    foundSoFar: [{ fromUnixS: midnight }],
    gaps: [{ reason: 'The thunderstorm forecast is out of date.' }],
  });
});

it('fails if there is no forecast', async () => {
  await expect(loadThunderstormChances(routeAt(3), RUN)).rejects.toThrow('no thunderstorm');
});

it('reads the same run only once for a route', async () => {
  const [folder, route] = ['data_run/ncep_nbm_conus/2026/12/30/1200Z/', routeAt(0.5)];
  upload('1200Z', 'thunderstorm_probability.om', 'meta.json');
  const values = { timesUnixS: [RUN + HOUR_S], places: [new Float32Array([10])] };
  vi.mocked(readAtPlaces).mockReset().mockRejectedValueOnce(new Error('No answer.'));
  await expect(loadThunderstormChances(route, RUN)).rejects.toThrow('No answer.');
  answerWith(values);
  const first = await loadThunderstormChances(route, RUN);
  expect(await loadThunderstormChances(route, RUN)).toEqual(first);
  expect(readAtPlaces).toHaveBeenCalledTimes(2);
  bucket.upload(`${folder}thunderstorm_probability.om`, 'newer');
  bucket.upload(`${folder}meta.json`, 'newer');
  await loadThunderstormChances(route, RUN);
  expect(readAtPlaces).toHaveBeenCalledTimes(3);
});

it('takes the highest chance while the boat can be in the area', async () => {
  upload('1200Z', 'thunderstorm_probability.om', 'meta.json');
  const timesUnixS = [1, 2, 3, 4, 5].map((hour) => RUN + hour * HOUR_S);
  answerWith({ timesUnixS, places: [new Float32Array([90, 20, 40, 30, 80])] });
  const area = {
    places: [{ latDeg: 40, lonDeg: -70 }],
    fromUnixS: RUN + 1.5 * HOUR_S,
    untilUnixS: RUN + 3.5 * HOUR_S,
  };
  expect(await loadThunderstormChances(area, RUN)).toMatchObject({
    state: 'complete',
    found: [{ percent: 40, fromUnixS: RUN + 2 * HOUR_S, untilUnixS: RUN + 3 * HOUR_S }],
  });
});
