import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Position } from '../position';
import type { LatLonBox } from '../weather/cropping';
import { FakeBucket } from '../weather/testFiles/fakeBucket';
import { unpackWindFile } from '../weather/testFiles/unpackWindFile';
import { loadCurrents } from './currents';
import { loadOpenMeteoWater } from './openMeteoWater';

vi.mock('./openMeteoWater', { spy: true });

const HOUR_S = 3600;
const RUN_TIME = 1798675200; // 2026-12-31 00:00 UTC
const LAST_HOUR = 6;
const [ROWS, COLUMNS, CHUNK_ROWS, CHUNK_COLUMNS] = [4, 5, 2, 3];
const TIME_BYTES = 8;
const CHUNK_BYTES = CHUNK_ROWS * CHUNK_COLUMNS * 4;
const LAND = -99999;
const MISSING = -32768;

const { MODELS } = vi.hoisted(() => {
  /** A grid of 4 x 5 points, stored as 2 x 2 chunks. The chunk in the north east is all land. */
  const model = (name: string, folder: string, isLake: boolean, firstLonDeg: number) => ({
    name,
    folder,
    isLake,
    runHoursUtc: [0, 6, 12, 18],
    firstHour: 0,
    lastHour: 6,
    everyHours: 1,
    fileBytes: 8 + 8 * 24,
    timeOffset: 0,
    timeZeroUnixS: 1000,
    grid: {
      kind: 'lat_lon',
      first_lat_deg: 40,
      lat_step_deg: 0.25,
      first_lon_deg: firstLonDeg,
      lon_step_deg: 0.25,
      model_rows: 4,
      model_columns: 5,
      wraps: false,
    },
    chunkColumns: 3,
    chunks: [
      { firstRow: 0, firstColumn: 0, firstWaterRow: 0, lastWaterRow: 1 },
      { firstRow: 0, firstColumn: 3, firstWaterRow: 1, lastWaterRow: 1 },
      { firstRow: 2, firstColumn: 0, firstWaterRow: 2, lastWaterRow: 3 },
    ].map((chunk, i) => ({ ...chunk, uOffset: 8 + i * 24, vOffset: 8 + (4 + i) * 24 })),
  });
  return { MODELS: [model('Test Bay', 'bay', false, -70), model('Test Lake', 'lake', true, -85)] };
});
vi.mock('./coastalModels.json', () => ({ default: MODELS }));

let bucket: FakeBucket;

beforeEach(() => {
  bucket = new FakeBucket();
  vi.stubGlobal('fetch', bucket.fetch);
  vi.useFakeTimers({ toFake: ['Date'], now: (RUN_TIME + 2 * HOUR_S) * 1000 });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Tells the hour, the row and the column. One point is land, and so is the east but for row 1. */
function eastward(hour: number, row: number, column: number): number {
  const isLand = (row === 1 && column === 1) || (row !== 1 && column >= 3);
  return isLand ? LAND : hour + row / 10 + column / 100;
}

function pathOf(folder: string, hour: number): string {
  return `${folder}/netcdf/2026/12/31/${folder}.t00z.20261231.regulargrid.f00${hour}.nc`;
}

function uploadHour(folder: string, hour: number, timeUnixS = RUN_TIME + hour * HOUR_S): void {
  const file = new DataView(new ArrayBuffer(TIME_BYTES + 8 * CHUNK_BYTES));
  // Real files are off by this much.
  file.setFloat64(0, timeUnixS - 1000 + 2e-7, true);
  for (let row = 0; row < ROWS; row++) {
    for (let column = 0; column < COLUMNS; column++) {
      const chunk = 2 * Math.floor(row / CHUNK_ROWS) + Math.floor(column / CHUNK_COLUMNS);
      const inChunk = (row % CHUNK_ROWS) * CHUNK_COLUMNS + (column % CHUNK_COLUMNS);
      const offset = TIME_BYTES + chunk * CHUNK_BYTES + inChunk * 4;
      const value = eastward(hour, row, column);
      file.setFloat32(offset, value, true);
      file.setFloat32(offset + 4 * CHUNK_BYTES, value === LAND ? LAND : -value, true);
    }
  }
  bucket.upload(pathOf(folder, hour), new Uint8Array(file.buffer));
}

function uploadRun(folder: string): void {
  for (let hour = 0; hour <= LAST_HOUR; hour++) uploadHour(folder, hour);
}

function load(westDeg: number, fromHour: number, untilHour: number) {
  const area: LatLonBox = {
    southDeg: 39,
    northDeg: 41.8,
    westDeg: westDeg - 1,
    eastDeg: westDeg + 2,
  };
  const way: Position[] = [
    { latDeg: 40.2, lonDeg: westDeg + 0.2 },
    { latDeg: 40.6, lonDeg: westDeg + 0.8 },
  ];
  return loadCurrents(area, RUN_TIME + fromHour * HOUR_S, RUN_TIME + untilHour * HOUR_S, way);
}
const loadBay = (fromHour: number, untilHour: number) => load(-70, fromHour, untilHour);
const loadLake = (fromHour: number, untilHour: number) => load(-85, fromHour, untilHour);

function thousandths(hours: number[], sign: number): number[] {
  return hours.flatMap((hour) =>
    Array.from({ length: ROWS * COLUMNS }, (_, i) => {
      const value = eastward(hour, Math.floor(i / COLUMNS), i % COLUMNS);
      return value === LAND ? MISSING : 0 + Math.round(sign * value * 1000);
    }),
  );
}

test('reads the hours around the passage, with land as missing', async () => {
  uploadRun('bay');
  const { files, runs } = await loadBay(2.5, 3.5);
  const { header, integers } = unpackWindFile(files[0] ?? null);
  expect(runs).toEqual([{ model: 'Test Bay', timeUnixS: RUN_TIME }]);
  expect(header).toMatchObject({
    model: 'Test Bay',
    wind_axes: 'true_north',
    valid_times_unix_s: [2, 3, 4].map((hour) => RUN_TIME + hour * HOUR_S),
    model_last_time_unix_s: RUN_TIME + LAST_HOUR * HOUR_S,
    variables: [
      { name: 'current_u', units: 'm/s', scale: 0.001 },
      { name: 'current_v', units: 'm/s', scale: 0.001 },
    ],
  });
  expect(integers).toEqual([...thousandths([2, 3, 4], 1), ...thousandths([2, 3, 4], -1)]);
});

test('refuses a file that is for another hour than its name says', async () => {
  uploadRun('lake');
  uploadHour('lake', 3, RUN_TIME + 4 * HOUR_S);
  const { files, notices } = await loadLake(2, 4);
  expect(files).toEqual([]);
  expect(notices).toEqual([
    'Test Lake could not be loaded. A file of Test Lake is for another hour than its name says.',
    'No current is known for this area at that time. The route is worked out as if there were none.',
  ]);
});

test('refuses files with a new layout', async () => {
  uploadRun('lake');
  bucket.upload(pathOf('lake', 3), new Uint8Array(500));
  const { files, notices } = await loadLake(2, 4);
  expect(files).toEqual([]);
  expect(notices[0]).toContain('NOAA changed its files for Test Lake');
});

test('keeps the coastal current when the global one fails, and says so', async () => {
  uploadRun('bay');
  const { files, notices } = await loadBay(2, 4);
  expect(files).toHaveLength(1);
  expect(notices).toEqual([
    'Copernicus current could not be loaded. There is no complete Copernicus current run from the last 7 days.',
    'Away from the coast the route is worked out as if there were no current.',
  ]);
});

test('says what takes the place of a coastal current that fails', async () => {
  vi.mocked(loadOpenMeteoWater).mockResolvedValueOnce({
    files: [new Uint8Array([1])],
    runs: [{ model: 'Copernicus current', timeUnixS: RUN_TIME }],
    notices: ['Global notice.'],
  });
  const { files, notices } = await loadBay(2, 4);
  expect(files).toHaveLength(1);
  expect(notices).toEqual([
    'Test Bay could not be loaded. There is no recent run of Test Bay.',
    'The global model takes its place.',
    'Global notice.',
  ]);
});

test('says how old a current is when there should be a newer one', async () => {
  uploadRun('lake');
  vi.setSystemTime((RUN_TIME + 10 * HOUR_S) * 1000);
  expect((await loadLake(4, 6)).notices).toEqual([]);
  vi.setSystemTime((RUN_TIME + 12 * HOUR_S) * 1000);
  expect((await loadLake(4, 6)).notices).toEqual([
    'The newest Test Lake run is 12 hours old. There should be a newer one by now.',
  ]);
});

test('says when the forecast stops before the passage might', async () => {
  uploadRun('lake');
  const { notices } = await loadLake(2, 48);
  expect(notices).toEqual([
    'The forecast of Test Lake ends on December 31 at 06:00 UTC. After that the route is worked out as if there were no current.',
  ]);
});

test('does not take a run that is still being uploaded', async () => {
  uploadHour('lake', 0);
  const { files, notices } = await loadLake(2, 4);
  expect(files).toEqual([]);
  expect(notices[0]).toBe('Test Lake could not be loaded. There is no recent run of Test Lake.');
});
