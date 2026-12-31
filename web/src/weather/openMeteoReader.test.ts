import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ECMWF, HRRR, RRFS, expectedHours, type OpenMeteoModel } from './openMeteoModels';
import { findCompleteRuns, readWindFile, RunBeingUploadedError, toWindUV } from './openMeteoReader';
import { FakeBucket } from './testFiles/fakeBucket';
import { unpackWindFile } from './testFiles/unpackWindFile';

const RUN_TIME = 1798632000;
const HOUR_S = 3600;
const NOON = 'data_run/test_model/2026/12/30/1200Z/';
const MORNING = 'data_run/test_model/2026/12/30/0600Z/';
const LAST_HOUR = 2;
const AREA = { southDeg: -10, westDeg: 160, northDeg: 10, eastDeg: -160 };

const TEST_MODEL: OpenMeteoModel = {
  name: 'RRFS',
  folder: 'test_model',
  wind: { kind: 'u_v', u: 'u', v: 'v' },
  gust: 'gust',
  windAxes: 'true_north',
  grid: {
    kind: 'lat_lon',
    first_lat_deg: -25,
    lat_step_deg: 10,
    first_lon_deg: -180,
    lon_step_deg: 30,
    model_rows: 6,
    model_columns: 12,
    wraps: true,
  },
  marginCells: 2,
  hourBlocks: () => [{ untilHour: LAST_HOUR, everyHours: 1 }],
};

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

let bucket: FakeBucket;

beforeEach(() => {
  bucket = new FakeBucket();
  vi.stubGlobal('fetch', bucket.fetch);
});
afterEach(() => vi.unstubAllGlobals());

function uploadMeta(folder: string, runTimeUnixS: number, hours: number[]): void {
  const times = hours.map((hour) => new Date((runTimeUnixS + hour * HOUR_S) * 1000).toISOString());
  bucket.upload(`${folder}meta.json`, JSON.stringify({ valid_times: times }));
}

function uploadRun(folder: string, runTimeUnixS: number): void {
  for (const name of ['u', 'v', 'gust']) bucket.uploadTestFile(`${folder}${name}.om`, name);
  uploadMeta(folder, runTimeUnixS, [0, 1, 2]);
}

async function newestRun(model = TEST_MODEL) {
  const { runs, notices } = await findCompleteRuns(model, 1, RUN_TIME + 9 * HOUR_S);
  const run = runs[0];
  if (!run) throw new Error('no run');
  return { run, notices };
}

async function readNewest(firstHour = 0, lastHour = LAST_HOUR, model = TEST_MODEL) {
  const { run } = await newestRun(model);
  return unpackWindFile(await readWindFile(run, AREA, { firstHour, lastHour }));
}

/** The value the test files hold, at the points of AREA across the date line. */
function expectedIntegers(hour: number, extraWind = 0): number[] {
  const rows = [0, 1, 2, 3, 4, 5];
  const columns = [9, 10, 11, 0, 1, 2, 3];
  return rows.flatMap((row) =>
    columns.map((column) => Math.round((10 * hour + row + column / 100 + extraWind) * 100)),
  );
}

describe('readWindFile', () => {
  it('reads the area across the date line and matches gusts by time', async () => {
    uploadRun(NOON, RUN_TIME);
    const { header, integers } = await readNewest(1, 2);
    const u = [...expectedIntegers(1), ...expectedIntegers(2)];
    const gust = [...expectedIntegers(1, 50), ...expectedIntegers(2, 50)];
    expect(header.valid_times_unix_s).toEqual([RUN_TIME + HOUR_S, RUN_TIME + 2 * HOUR_S]);
    expect(integers).toEqual([...u, ...u.map((value) => 0 - value), ...gust]);
  });

  it('leaves the gust empty at hour 0, where the file has none', async () => {
    uploadRun(NOON, RUN_TIME);
    const { integers } = await readNewest(0, 1);
    const cells = expectedIntegers(0).length;
    expect(integers.slice(4 * cells, 5 * cells)).toEqual(Array(cells).fill(-32768));
    expect(integers.slice(5 * cells)).toEqual(expectedIntegers(1, 50));
  });

  it('writes the end of the whole run, not of the part that was read', async () => {
    uploadRun(NOON, RUN_TIME);
    const { header } = await readNewest(0, 1);
    expect(header.model_last_time_unix_s).toBe(RUN_TIME + LAST_HOUR * HOUR_S);
  });

  it('starts over when a file changes while it is read', async () => {
    uploadRun(NOON, RUN_TIME);
    const { run } = await newestRun();
    let rangesOfU = 0;
    bucket.beforeAnswer = (path, range) => {
      if (path !== `${NOON}u.om` || range === null || ++rangesOfU !== 2) return;
      bucket.uploadTestFile(path, 'u_uploaded_again');
      uploadMeta(NOON, RUN_TIME, [0, 1, 2]);
    };
    const file = unpackWindFile(await readWindFile(run, AREA, { firstHour: 0, lastHour: 0 }));
    expect(rangesOfU).toBeGreaterThan(2);
    expect(file.integers.slice(0, expectedIntegers(0).length)).toEqual(expectedIntegers(0, 1));
  });

  it('stops when the run is still being uploaded again', async () => {
    uploadRun(NOON, RUN_TIME);
    const { run } = await newestRun();
    bucket.uploadTestFile(`${NOON}u.om`, 'u_uploaded_again');
    const reading = readWindFile(run, AREA, { firstHour: 0, lastHour: 0 });
    await expect(reading).rejects.toThrow(RunBeingUploadedError);
  });

  it('starts over when a file got shorter while it was read', async () => {
    uploadRun(NOON, RUN_TIME);
    const longerThanOneBlock = new Uint8Array(200_000);
    bucket.upload(`${NOON}u.om`, longerThanOneBlock);
    uploadMeta(NOON, RUN_TIME, [0, 1, 2]);
    const { run } = await newestRun();
    bucket.uploadTestFile(`${NOON}u.om`, 'u');
    uploadMeta(NOON, RUN_TIME, [0, 1, 2]);
    const file = unpackWindFile(await readWindFile(run, AREA, { firstHour: 0, lastHour: 0 }));
    expect(file.integers.slice(0, expectedIntegers(0).length)).toEqual(expectedIntegers(0));
  });

  it('sends no more requests after the first failure', async () => {
    uploadRun(NOON, RUN_TIME);
    bucket.uploadTestFile(`${NOON}u.om`, 'u_in_knots');
    uploadMeta(NOON, RUN_TIME, [0, 1, 2]);
    const { run } = await newestRun();
    const requests: string[] = [];
    bucket.beforeAnswer = async (path) => {
      requests.push(path.slice(NOON.length));
      if (path === `${NOON}u.om`) return;
      await wait(20);
      if (path === `${NOON}v.om`) throw new TypeError('Failed to fetch');
    };
    const reading = readWindFile(run, AREA, { firstHour: 0, lastHour: 2 });
    await expect(reading).rejects.toThrow('u is in kn');
    await wait(600);
    expect(requests.sort()).toEqual(['gust.om', 'u.om', 'v.om']);
  });

  it('includes the hours around a time between two steps', async () => {
    uploadRun(NOON, RUN_TIME);
    const { header } = await readNewest(0.5, 1.5);
    expect(header.valid_times_unix_s).toEqual([0, 1, 2].map((hour) => RUN_TIME + hour * HOUR_S));
  });

  it('refuses a first hour after the last one', async () => {
    uploadRun(NOON, RUN_TIME);
    await expect(readNewest(2, 1)).rejects.toThrow('first hour (2) is after the last hour (1)');
  });

  it('refuses more wind than a browser can hold before it reads any', async () => {
    const world = { southDeg: -90, westDeg: -180, northDeg: 90, eastDeg: 180 };
    const run = {
      model: ECMWF,
      folder: NOON,
      timeUnixS: RUN_TIME,
      validTimesUnixS: expectedHours(ECMWF, 12).map((hour) => RUN_TIME + hour * HOUR_S),
      files: new Map(),
    };
    const reading = readWindFile(run, world, { firstHour: 0, lastHour: 360 });
    await expect(reading).rejects.toThrow('Choose a smaller area or fewer hours.');
  });

  it('turns stored speeds and directions into u and v', async () => {
    const model: OpenMeteoModel = {
      ...TEST_MODEL,
      wind: { kind: 'speed_direction', speed: 'speed', direction: 'direction' },
      gust: null,
    };
    bucket.uploadTestFile(`${NOON}speed.om`, 'u');
    bucket.uploadTestFile(`${NOON}direction.om`, 'direction');
    uploadMeta(NOON, RUN_TIME, [0, 1, 2]);
    const { integers } = await readNewest(1, 1, model);
    const cells = expectedIntegers(1).length;
    // The first points of each row at hour 1. The wind turns from east through south to west.
    const column = 0.09;
    expect(integers[0]).toBe(Math.round(-(10 + column) * 100));
    expect(integers[cells]).toBeCloseTo(0);
    expect(integers[3 * 7]).toBeCloseTo(0);
    expect(integers[cells + 3 * 7]).toBe(Math.round((13 + column) * 100));
    // One point has a speed but no direction.
    const isMissing = (value: number, i: number) => (value === -32768 ? [i] : []);
    expect(integers.flatMap(isMissing)).toEqual([5 * 7 + 3, cells + 5 * 7 + 3]);
  });

  it('refuses a unit it does not know', async () => {
    uploadRun(NOON, RUN_TIME);
    bucket.uploadTestFile(`${NOON}u.om`, 'u_in_knots');
    uploadMeta(NOON, RUN_TIME, [0, 1, 2]);
    await expect(readNewest()).rejects.toThrow('u is in kn, but m/s was expected.');
  });

  it('refuses a wind file that lacks an hour, and hours past the end of the run', async () => {
    uploadRun(NOON, RUN_TIME);
    bucket.uploadTestFile(`${NOON}v.om`, 'v_without_hour_2');
    uploadMeta(NOON, RUN_TIME, [0, 1, 2]);
    await expect(readNewest()).rejects.toThrow('RRFS run from 12:00 has no v for hour 2.');
    await expect(readNewest(0, 3)).rejects.toThrow('ends at hour 2, but hour 3 was asked for');
  });
});

describe('findCompleteRuns', () => {
  it('gives the date when the complete run is from another day', async () => {
    uploadRun('data_run/test_model/2026/12/29/1200Z/', RUN_TIME - 24 * HOUR_S);
    bucket.uploadTestFile(`${NOON}u.om`, 'u');
    const { notices } = await newestRun();
    expect(notices).toEqual(['RRFS run from 12:00 is not complete. Using 12:00 on December 29.']);
  });

  const notice = 'RRFS run from 12:00 is not complete. Using 06:00.';

  it('has nothing to say when the newest run is complete', async () => {
    uploadRun(NOON, RUN_TIME);
    const { run, notices } = await newestRun();
    expect(run.folder).toBe(NOON);
    expect(notices).toEqual([]);
  });

  it.each([
    {
      reason: 'meta.json is not there yet',
      breakNoon: () => {
        bucket.uploadTestFile(`${NOON}u.om`, 'u');
      },
    },
    {
      reason: 'meta.json lists too few hours',
      breakNoon: () => {
        uploadRun(NOON, RUN_TIME);
        uploadMeta(NOON, RUN_TIME, [0, 1]);
      },
    },
    {
      reason: 'a file is newer than meta.json',
      breakNoon: () => {
        uploadRun(NOON, RUN_TIME);
        bucket.uploadTestFile(`${NOON}v.om`, 'v');
      },
    },
  ])('uses the run before it when $reason', async ({ breakNoon }) => {
    uploadRun(MORNING, RUN_TIME - 6 * HOUR_S);
    breakNoon();
    const { run, notices } = await newestRun();
    expect(run.folder).toBe(MORNING);
    expect(notices).toEqual([notice]);
  });

  it('lists several runs, newest first, across days', async () => {
    const evening = 'data_run/test_model/2026/12/29/1800Z/';
    uploadRun(evening, RUN_TIME - 18 * HOUR_S);
    uploadRun(MORNING, RUN_TIME - 6 * HOUR_S);
    uploadRun(NOON, RUN_TIME);
    const { runs } = await findCompleteRuns(TEST_MODEL, 3, RUN_TIME);
    expect(runs.map((run) => run.folder)).toEqual([NOON, MORNING, evening]);
  });

  it('says so when there are not enough runs', async () => {
    await expect(newestRun()).rejects.toThrow('Found 0 complete RRFS runs');
  });
});

describe('toWindUV', () => {
  it.each([
    { from: 'north', directionDeg: 0, u: 0, v: -10 },
    { from: 'east', directionDeg: 90, u: -10, v: 0 },
    { from: 'south west', directionDeg: 225, u: 7.0711, v: 7.0711 },
  ])('sends wind from the $from the other way', ({ directionDeg, u, v }) => {
    const [windU, windV] = toWindUV(10, directionDeg);
    expect(windU).toBeCloseTo(u, 4);
    expect(windV).toBeCloseTo(v, 4);
  });
});

it('expects the hours each run really has', () => {
  expect(expectedHours(HRRR, 12)).toHaveLength(49);
  expect(expectedHours(HRRR, 15)).toHaveLength(19);
  expect(expectedHours(RRFS, 6)).toHaveLength(85);
  expect(expectedHours(ECMWF, 0)).toHaveLength(145);
  expect(expectedHours(ECMWF, 18)).toHaveLength(109);
});
