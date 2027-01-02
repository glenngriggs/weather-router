/**
 * Takes the habits of HRRR out of a saved file, with the code of the site. Everything else stays as
 * it was. Usage: node correctHrrr.ts raw.wind corrected.wind
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Crop, LambertGrid } from '../web/src/weather/windFile';

// The site is built with Vite, which finds files without their ending and reads JSON as it is.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('.json')) {
      return { ...nextResolve(specifier, context), importAttributes: { type: 'json' } };
    }
    const isShort = specifier.startsWith('.') && !specifier.endsWith('.ts');
    return nextResolve(isShort ? `${specifier}.ts` : specifier, context);
  },
});
const { correctHabits } = await import('../web/src/weather/habits.ts');

const START_BYTES = 5;
const HEADER_LENGTH_BYTES = 4;
const HOUR_S = 3600;

/** What is read of the header in docs/WIND_FILE.md. */
interface Header {
  model: string;
  run_time_unix_s: number;
  valid_times_unix_s: number[];
  grid: LambertGrid & { crop: Crop };
  variables: { name: string }[];
}

const [rawPath, correctedPath] = process.argv.slice(2);
if (!rawPath || !correctedPath) throw new Error('Usage: node correctHrrr.ts raw corrected');
const raw = readFileSync(rawPath);
const content = gunzipSync(raw.subarray(START_BYTES));
const valuesAt = HEADER_LENGTH_BYTES + content.readUInt32LE(0);
const header = JSON.parse(content.toString('utf8', HEADER_LENGTH_BYTES, valuesAt)) as Header;
const names = header.variables.map(({ name }) => name).join();
if (header.model !== 'HRRR' || !names.startsWith('wind_u,wind_v')) {
  throw new Error(`${rawPath} is not wind of HRRR.`);
}

// A copy, because the numbers may begin at an odd byte.
const values = new Int16Array(new Uint8Array(content.subarray(valuesAt)).buffer);
const { crop } = header.grid;
const count = header.valid_times_unix_s.length * crop.rows * crop.columns;
const hoursAhead = header.valid_times_unix_s.map(
  (time) => (time - header.run_time_unix_s) / HOUR_S,
);
correctHabits(
  values.subarray(0, count),
  values.subarray(count, 2 * count),
  header.grid,
  hoursAhead,
);
const corrected = [content.subarray(0, valuesAt), new Uint8Array(values.buffer)];
writeFileSync(
  correctedPath,
  Buffer.concat([raw.subarray(0, START_BYTES), gzipSync(Buffer.concat(corrected))]),
);
