import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { unpackWindFile } from '../web/src/weather/testFiles/unpackWindFile.ts';

interface Example {
  crop: { first_row: number; first_column: number; rows: number; columns: number };
  /** First all of u, then all of v. */
  raw: number[];
  corrected: number[];
}

const EXAMPLES = new URL('../web/src/weather/testFiles/habits.json', import.meta.url);
const { hoursAhead, examples } = JSON.parse(readFileSync(EXAMPLES, 'utf8')) as {
  hoursAhead: number;
  examples: Record<string, Example>;
};
const HRRR_GRID = {
  kind: 'lambert',
  earth_radius_m: 6371229,
  tangent_lat_deg: 38.5,
  central_lon_deg: -97.5,
  first_lat_deg: 21.138123,
  first_lon_deg: -122.719528,
  step_m: 3000,
  model_rows: 1059,
  model_columns: 1799,
};
const GUST = 2500;

function windFile(model: string, { crop, raw }: Example): Buffer {
  const names = ['wind_u', 'wind_v', 'gust'];
  const header = Buffer.from(
    JSON.stringify({
      model,
      run_time_unix_s: 0,
      valid_times_unix_s: [hoursAhead * 3600],
      grid: { ...HRRR_GRID, crop },
      variables: names.map((name) => ({ name, units: 'm/s', scale: 0.01, offset: 0 })),
    }),
  );
  const length = Buffer.alloc(4);
  length.writeUInt32LE(header.length);
  const gusts = Array<number>(crop.rows * crop.columns).fill(GUST);
  const values = Buffer.from(new Int16Array([...raw, ...gusts]).buffer);
  const start = Buffer.from([...Buffer.from('WIND'), 1]);
  return Buffer.concat([start, gzipSync(Buffer.concat([length, header, values]))]);
}

function correct(raw: Buffer): Buffer {
  const folder = mkdtempSync(join(tmpdir(), 'hrrr-'));
  try {
    const [from, to] = [join(folder, 'raw.wind'), join(folder, 'corrected.wind')];
    writeFileSync(from, raw);
    execFileSync(process.execPath, [join(import.meta.dirname, 'correctHrrr.ts'), from, to], {
      stdio: 'pipe',
    });
    return readFileSync(to);
  } finally {
    rmSync(folder, { recursive: true });
  }
}

for (const [place, example] of Object.entries(examples)) {
  test(`corrects the wind of ${place} as the site does, and nothing else`, () => {
    const raw = windFile('HRRR', example);
    const before = unpackWindFile(raw);
    const after = unpackWindFile(correct(raw));
    const count = example.raw.length;
    assert.deepEqual(after.integers.slice(0, count), example.corrected);
    assert.notDeepEqual(example.corrected, example.raw);
    assert.deepEqual(after.integers.slice(count), before.integers.slice(count));
    assert.deepEqual({ ...after, integers: [] }, { ...before, integers: [] });
  });
}

test('refuses the wind of another model', () => {
  const [example] = Object.values(examples);
  assert.ok(example);
  assert.throws(() => correct(windFile('ECMWF', example)), /is not wind of HRRR/);
});
