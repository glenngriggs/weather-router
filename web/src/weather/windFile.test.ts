import { describe, expect, it } from 'vitest';
import { unpackWindFile } from './testFiles/unpackWindFile';
import {
  fileVariable,
  packWindFile,
  toFileInteger,
  type VariableName,
  type WindDescription,
} from './windFile';

const HOUR_S = 3600;
const RUN_TIME = 1798632000;
const CALM = Array<number>(12).fill(0);

/** Two hours on 2 x 3 points, in m/s. */
function smallWind(wind: Partial<Record<VariableName, number[]>>): WindDescription {
  const variables = { wind_u: CALM, wind_v: CALM, ...wind };
  return {
    model: 'GFS',
    source: 'https://example.com/run/',
    runTimeUnixS: RUN_TIME,
    modelLastTimeUnixS: RUN_TIME + 384 * HOUR_S,
    validTimesUnixS: [RUN_TIME, RUN_TIME + HOUR_S],
    windAxes: 'true_north',
    grid: {
      kind: 'lat_lon',
      first_lat_deg: -90,
      lat_step_deg: 10,
      first_lon_deg: -180,
      lon_step_deg: 10,
      model_rows: 19,
      model_columns: 36,
      wraps: true,
      crop: { first_row: 3, first_column: 34, rows: 2, columns: 3 },
    },
    variables: (['wind_u', 'wind_v', 'gust'] as const).flatMap((name) => {
      const values = variables[name];
      return values ? [fileVariable(name, 'm/s', Int16Array.from(values, toFileInteger))] : [];
    }),
  };
}

describe('packWindFile', () => {
  it('writes the layout of docs/WIND_FILE.md', async () => {
    const wind = smallWind({
      wind_u: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      wind_v: Array<number>(12).fill(-1.234),
      gust: [...Array<number>(6).fill(NaN), ...Array<number>(6).fill(20)],
    });
    const file = unpackWindFile(await packWindFile(wind));

    expect(file.start).toBe('WIND');
    expect(file.version).toBe(1);
    expect(file.header).toEqual({
      model: 'GFS',
      source: 'https://example.com/run/',
      run_time_unix_s: RUN_TIME,
      model_last_time_unix_s: RUN_TIME + 384 * HOUR_S,
      valid_times_unix_s: [RUN_TIME, RUN_TIME + HOUR_S],
      wind_axes: 'true_north',
      grid: wind.grid,
      variables: ['wind_u', 'wind_v', 'gust'].map((name) => ({
        name,
        units: 'm/s',
        scale: 0.01,
        offset: 0,
      })),
    });
    expect(file.integers).toEqual([
      ...[100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200],
      ...Array<number>(12).fill(-123),
      ...Array<number>(6).fill(-32768),
      ...Array<number>(6).fill(2000),
    ]);
  });

  it('accepts a point that never has wind, but not one that has it part of the time', async () => {
    const always = CALM.map((_, i) => (i % 6 === 2 ? NaN : 0));
    const later = CALM.map((_, i) => (i === 8 ? NaN : 0));
    await expect(packWindFile(smallWind({ wind_u: always, wind_v: always }))).resolves.toBeTruthy();
    await expect(packWindFile(smallWind({ wind_u: always }))).rejects.toThrow('wind_v at only');
    await expect(packWindFile(smallWind({ wind_u: later, wind_v: later }))).rejects.toThrow(
      'wind_u at only part of the hours. See hour 1.',
    );
  });

  it('gives nothing if the model has no wind in the area at all', async () => {
    const empty = CALM.map(() => NaN);
    expect(await packWindFile(smallWind({ wind_u: empty, wind_v: empty }))).toBeNull();
  });

  it('refuses an hour without any wind', async () => {
    const wind = smallWind({ wind_v: CALM.map((_, i) => (i < 6 ? 0 : NaN)) });
    await expect(packWindFile(wind)).rejects.toThrow('no wind_v in this area at hour 1');
  });
});

it('refuses a wind that no storm can reach', () => {
  expect(toFileInteger(-150)).toBe(-15000);
  expect(() => toFileInteger(151)).toThrow('impossible value of 151');
});
