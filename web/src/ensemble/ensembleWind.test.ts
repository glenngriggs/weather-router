import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LatLonBox } from '../weather/cropping';
import { FakeBucket } from '../weather/testFiles/fakeBucket';
import { unpackWindFile } from '../weather/testFiles/unpackWindFile';
import { countHours, findEnsemble, loadEnsemble } from './ensembleWind';
import storeFiles from './testFiles/store.json';

// The store and its values are described in testFiles/make_test_store.py.
const HOUR_S = 3600;
const FIRST_RUN = 1798502400; // 2026-12-29 00:00 UTC
const [SECOND_RUN, THIRD_RUN] = [FIRST_RUN + 24 * HOUR_S, FIRST_RUN + 48 * HOUR_S];
const NOW = THIRD_RUN + 9 * HOUR_S;
const FOLDER = 'ensemble/v0.2.0.icechunk';
const MISSING = -32768;
/** Rows 5 and 6 and columns 4 to 6, all in one tile. */
const ONE_TILE: LatLonBox = { northDeg: 15, southDeg: 0, westDeg: -120, eastDeg: -90 };

type Version = Exclude<keyof typeof storeFiles, `${string}/${string}`>;

let bucket: FakeBucket;
let tileReads: string[];

beforeEach(() => {
  bucket = new FakeBucket();
  tileReads = [];
  bucket.beforeAnswer = (path, range) => {
    // The list of tiles takes 64 bytes and is read on its own.
    const [first = 0, last = 0] = range?.match(/\d+/g)?.map(Number) ?? [];
    if (path.includes('/chunks/') && range && last - first + 1 !== 64) tileReads.push(range);
  };
  const { fetch } = globalThis;
  // The Zstandard reader fetches itself from a data address.
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    url.startsWith('data:') ? fetch(url, init) : bucket.fetch(url, init),
  );
});
afterEach(() => vi.unstubAllGlobals());

function upload(version: Version): void {
  const href = `https://some-bucket.s3.us-west-2.amazonaws.com/${FOLDER}`;
  bucket.upload(
    'ecmwf-ifs-ens-forecast-15-day-0-25-degree/collection.json',
    JSON.stringify({ assets: { 'icechunk-https': { href } } }),
  );
  const decode = (base64: string) => new Uint8Array(Buffer.from(base64, 'base64'));
  bucket.upload(`${FOLDER}/repo`, decode(storeFiles[version]));
  for (const [path, content] of Object.entries(storeFiles)) {
    if (path.includes('/')) bucket.upload(`${FOLDER}/${path}`, decode(content));
  }
}

function find(box = ONE_TILE, fromHour = 48, untilHour = 57) {
  const span = {
    fromUnixS: FIRST_RUN + fromHour * HOUR_S,
    untilUnixS: FIRST_RUN + untilHour * HOUR_S,
  };
  return findEnsemble(box, span, NOW);
}

async function load(...request: Parameters<typeof find>) {
  const progress: number[] = [];
  const offer = await find(...request);
  const ensemble = await loadEnsemble(offer, ({ doneBytes }) => progress.push(doneBytes));
  return { offer, progress, ...ensemble, files: ensemble.members.map(unpackWindFile) };
}

/** Eastward wind in hundredths of a m/s, ordered by hour, row and column. */
function expectedU(
  run: number,
  member: number,
  hours: number[],
  rows: number[],
  columns: number[],
) {
  return hours.flatMap((hour) =>
    rows.flatMap((row) =>
      columns.map((column) => 3500 * run + 1100 * hour + 350 * member + 25 * row + column),
    ),
  );
}

describe('loadEnsemble', () => {
  it('gives one file for each member, in order', async () => {
    upload('two_whole_runs');
    const { files, runTimeUnixS, notices } = await load(ONE_TILE, 24, 30);
    expect(runTimeUnixS).toBe(SECOND_RUN);
    expect(notices).toEqual([]);
    expect(files).toHaveLength(3);
    files.forEach(({ header, integers }, member) => {
      const u = expectedU(1, member, [0, 1, 2, 3], [5, 6], [4, 5, 6]);
      const gust = u.map((value, i) => (i < 6 ? MISSING : value + 500));
      expect(integers).toEqual([...u, ...u.map((value) => -value), ...gust]);
      expect(header).toMatchObject({
        model: 'ECMWF ensemble',
        run_time_unix_s: SECOND_RUN,
        model_last_time_unix_s: SECOND_RUN + 36 * HOUR_S,
        valid_times_unix_s: [0, 3, 6, 36].map((hour) => SECOND_RUN + hour * HOUR_S),
        wind_axes: 'true_north',
      });
    });
  });

  it('leaves out the hours before the passage and keeps all after it for slow members', async () => {
    upload('two_whole_runs');
    const { files } = await load(ONE_TILE, 28, 29);
    expect(files[0]?.header.valid_times_unix_s).toEqual([
      SECOND_RUN + 3 * HOUR_S,
      SECOND_RUN + 6 * HOUR_S,
      SECOND_RUN + 36 * HOUR_S,
    ]);
    expect(files[0]?.integers.slice(0, 12)).toEqual(expectedU(1, 0, [1, 2], [5, 6], [4, 5, 6]));
  });

  it('reads across the date line, from several tiles and files', async () => {
    upload('two_whole_runs');
    const box = { northDeg: 0, southDeg: -45, westDeg: 150, eastDeg: -165 };
    const { files, offer } = await load(box, 24, 24);
    expect(offer.tiles).toHaveLength(3 * 2 * 2);
    files.forEach(({ integers }, member) => {
      const u = expectedU(1, member, [0], [6, 7, 8, 9], [22, 23, 0, 1]);
      expect(integers.slice(0, 16)).toEqual(u);
    });
  });

  it('does not read the next tile when the area ends at the edge of one', async () => {
    upload('two_whole_runs');
    // Rows 4 to 7 and columns 4 to 7 fill one tile.
    const { files, offer } = await load(
      { northDeg: 30, southDeg: -15, westDeg: -120, eastDeg: -75 },
      24,
      24,
    );
    expect(offer.tiles).toHaveLength(3);
    const all = [4, 5, 6, 7];
    expect(files[2]?.integers.slice(0, 16)).toEqual(expectedU(1, 2, [0], all, all));
  });

  it('goes on with the run before if the newest one has a hole', async () => {
    upload('third_run_with_a_hole');
    const offer = await find();
    expect(offer.runTimeUnixS).toBe(THIRD_RUN);
    const { files, runTimeUnixS, notices } = await load();
    expect(runTimeUnixS).toBe(SECOND_RUN);
    expect(notices[0]).toBe(
      'The ECMWF ensemble run from December 31 is not complete. Using the one from December 30.',
    );
    expect(files[1]?.integers.slice(0, 6)).toEqual(expectedU(1, 1, [2], [5, 6], [4, 5, 6]));
  });

  it('uses a run with a hole somewhere else', async () => {
    upload('third_run_with_a_hole');
    const elsewhere = { northDeg: 90, southDeg: 60, westDeg: 0, eastDeg: 30 };
    expect((await load(elsewhere)).runTimeUnixS).toBe(THIRD_RUN);
  });
});

describe('findEnsemble', () => {
  it('tells the size before any wind is read', async () => {
    upload('two_whole_runs');
    const offer = await find(ONE_TILE, 24, 30);
    expect(tileReads).toEqual([]);
    const { progress } = await load(ONE_TILE, 24, 30);
    const readBytes = tileReads.map((range) => {
      const [first = 0, last = 0] = range.match(/\d+/g)?.map(Number) ?? [];
      return last - first + 1;
    });
    expect(offer.downloadBytes).toBe(readBytes.reduce((sum, bytes) => sum + bytes, 0));
    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(offer.downloadBytes);
  });

  it.each([
    ['a kind of wind', 'third_run_without_v'],
    ['a tile', 'third_run_without_a_tile'],
  ] as const)('uses the run before while %s is missing from the newest', async (_, version) => {
    upload(version);
    const { runTimeUnixS, notices } = await find();
    expect(runTimeUnixS).toBe(SECOND_RUN);
    expect(notices[0]).toMatch(/run from December 31 is not complete/);
  });

  it('says so if the forecast ends before the passage', async () => {
    upload('two_whole_runs');
    const { notices } = await find(ONE_TILE, 24, 72);
    expect(notices).toEqual([
      'The forecast of the ECMWF ensemble ends on December 31 at 12:00 UTC. A route that takes longer cannot be worked out with it.',
    ]);
  });

  it('says so if there are no gusts', async () => {
    upload('no_gusts');
    const { files, notices } = await load(ONE_TILE, 24, 30);
    expect(files[0]?.header.variables).toHaveLength(2);
    expect(notices).toEqual([expect.stringContaining('has no gusts')]);
  });

  it('refuses a time without a forecast', async () => {
    upload('two_whole_runs');
    await expect(find(ONE_TILE, 24 * 9, 24 * 10)).rejects.toThrow('no forecast for that time');
  });

  it('refuses wind in another unit', async () => {
    upload('v_in_knots');
    await expect(find()).rejects.toThrow('wind_v_10m in the ensemble store has a new form');
  });
});

describe('countHours', () => {
  it('takes the whole rest of the run, because it is in the download anyway', () => {
    expect(countHours({ needed: 20, available: 85 }, 1_000_000)).toBe(85);
  });

  it('takes as many hours as fit into a browser, but never fewer than the passage needs', () => {
    expect(countHours({ needed: 20, available: 85 }, 10_000_000)).toBe(60);
    expect(() => countHours({ needed: 61, available: 85 }, 10_000_000)).toThrow('too large');
  });
});
