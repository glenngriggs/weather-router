import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { loadOpenMeteoWater } from './openMeteoWater';
import { loadWaves } from './waves';
import { fileVariable, packWindFile } from '../weather/windFile';

vi.mock('./openMeteoWater', async (load) => ({
  ...(await load<typeof import('./openMeteoWater')>()),
  loadOpenMeteoWater: vi.fn(),
}));

const HOUR_S = 3600;
const NOW = Date.parse('2026-12-31T12:00Z') / 1000;
const RUN = NOW - 5 * HOUR_S;
const LAKE_MICHIGAN = { southDeg: 41, westDeg: -88.5, northDeg: 46, eastDeg: -85 };
const ECMWF_BYTES = new Uint8Array([9]);

const AREAS = {
  michigan: { south_deg: 41.5, west_deg: -88.2, north_deg: 46.2, east_deg: -84.6 },
  ontario: { south_deg: 43.1, west_deg: -80, north_deg: 44.4, east_deg: -75.9 },
};

let asked: string[];
let lakeFile: Uint8Array<ArrayBuffer>;

/** One hour of waves at two points. */
async function packWaves(): Promise<Uint8Array<ArrayBuffer>> {
  const file = await packWindFile({
    model: 'NOAA lake waves',
    source: 'made up',
    runTimeUnixS: RUN,
    modelLastTimeUnixS: RUN,
    validTimesUnixS: [RUN],
    windAxes: 'true_north',
    grid: {
      kind: 'lat_lon',
      first_lat_deg: 41,
      lat_step_deg: 1,
      first_lon_deg: -88,
      lon_step_deg: 1,
      model_rows: 1,
      model_columns: 2,
      wraps: false,
      crop: { first_row: 0, first_column: 0, rows: 1, columns: 2 },
    },
    variables: [fileVariable('wave_height', 'm', new Int16Array([100, 200]))],
  });
  return file ?? new Uint8Array();
}

function serve(lakeWaves: object, lakeFileStatus = 200) {
  vi.stubGlobal('fetch', (url: string) => {
    asked.push(url.split('/data/')[1] ?? url);
    if (!url.endsWith('status.json')) {
      return Promise.resolve(new Response(lakeFile, { status: lakeFileStatus }));
    }
    return Promise.resolve(
      Response.json({
        observations: { newest_data_unix_s: NOW, problem: null },
        lake_waves: lakeWaves,
      }),
    );
  });
}

beforeEach(async () => {
  asked = [];
  lakeFile = await packWaves();
  vi.useFakeTimers({ now: NOW * 1000, toFake: ['Date'] });
  vi.mocked(loadOpenMeteoWater).mockImplementation((_models, _area, _span, noticeOnUse) =>
    Promise.resolve({
      files: [ECMWF_BYTES],
      runs: [{ model: 'ECMWF waves', timeUnixS: RUN }],
      notices: noticeOnUse,
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const load = (hours = 24) => loadWaves(LAKE_MICHIGAN, NOW, NOW + hours * HOUR_S);

test('puts the waves of the right lake before those of ECMWF', async () => {
  serve({ newest_data_unix_s: RUN, problem: null, areas: AREAS });
  const waves = await load();
  expect(waves.files).toEqual([lakeFile, ECMWF_BYTES]);
  expect(waves.runs.map(({ model }) => model)).toEqual(['NOAA lake waves', 'ECMWF waves']);
  expect(waves.notices).toEqual([]);
  expect(asked).toEqual(['status.json', 'lake-waves/michigan.wind']);
});

test('tells of a problem, of old waves and of their end', async () => {
  const areas = { michigan: AREAS.michigan };
  serve({ newest_data_unix_s: NOW - 30 * HOUR_S, problem: 'DownloadError: NOAA is down.', areas });
  const { files, notices } = await load(100);
  expect(files).toHaveLength(2);
  expect(notices).toEqual([
    'The last update of NOAA lake waves had a problem: NOAA is down.',
    'The NOAA lake waves are 30 hours old.',
    // 120 hours after 06:00 on 30 December.
    'The forecast of NOAA lake waves ends on January 4 at 06:00 UTC. After that they come from ECMWF, which is often too low on the lakes.',
  ]);
});

test.each([
  ['no file', { newest_data_unix_s: null, problem: 'NOAA is down.', areas: {} }, 200],
  ['ice', { newest_data_unix_s: RUN, problem: null, areas: { ontario: AREAS.ontario } }, 200],
  [
    'a run that has ended',
    { newest_data_unix_s: NOW - 121 * HOUR_S, problem: null, areas: AREAS },
    200,
  ],
  ['a file that is lost', { newest_data_unix_s: RUN, problem: null, areas: AREAS }, 404],
])('uses ECMWF and warns that it is too low when there is %s', async (_, lakeWaves, status) => {
  serve(lakeWaves, status);
  const { files, notices } = await load();
  expect(files).toEqual([ECMWF_BYTES]);
  expect(notices.join(' ')).toMatch(/There are no NOAA lake waves|could not be loaded/);
  expect(notices.join(' ')).toContain('Expect rougher water');
});

test.each([
  ['a web page', () => new TextEncoder().encode('<!doctype html>')],
  ['only its first half', () => lakeFile.slice(0, lakeFile.length / 2)],
  ['another version', () => lakeFile.with(4, 9)],
])('goes on without a lake file that is %s, and says so', async (_, broken) => {
  lakeFile = broken();
  serve({ newest_data_unix_s: RUN, problem: null, areas: AREAS });
  const { files, notices } = await load();
  expect(files).toEqual([ECMWF_BYTES]);
  expect(notices[0]).toBe(
    'NOAA lake waves for Lake Michigan could not be used. The file is damaged.',
  );
  expect(notices.join(' ')).toContain('Expect rougher water');
});

test('says so if only the lake waves are left', async () => {
  vi.mocked(loadOpenMeteoWater).mockResolvedValue({
    files: [],
    runs: [],
    notices: ['ECMWF waves could not be loaded. The server is down.'],
  });
  serve({ newest_data_unix_s: RUN, problem: null, areas: AREAS });
  const { files, notices } = await load();
  expect(files).toEqual([lakeFile]);
  expect(notices).toEqual([
    'ECMWF waves could not be loaded. The server is down.',
    'Outside NOAA lake waves the route is worked out for flat water.',
  ]);
});
