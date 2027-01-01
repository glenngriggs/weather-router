import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { initSync } from '../engine/pkg/weather_router_web.js';
import type { RoutePoint } from '../geometry';
import { chartFinder, closeGaps, type Charted, type Coverage } from './chartCoverage';
import { checkDepths } from './checkDepths';

const WASM = new URL('../engine/pkg/weather_router_web_bg.wasm', import.meta.url);

beforeAll(() => initSync({ module: readFileSync(WASM) }));
afterEach(() => vi.unstubAllGlobals());

const square = (west: number, south: number, east: number, north: number) => [
  [west, south],
  [east, south],
  [east, north],
  [west, north],
  [west, south],
];

/** From 0 to 1 east a good chart with a hole, and from 1 to 2 east a coarse one. */
const COVERAGE: Coverage = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { scale: 80_000 },
      geometry: {
        type: 'MultiPolygon',
        coordinates: [[square(0, 0, 1, 1), square(0.4, 0.4, 0.6, 0.6)]],
      },
    },
    {
      type: 'Feature',
      properties: { scale: 350_000 },
      geometry: { type: 'MultiPolygon', coordinates: [[square(1, 0, 2, 1)]] },
    },
  ],
};

test('knows where there is a good chart, a coarse one or none', () => {
  const find = chartFinder(COVERAGE);
  expect(find({ latDeg: 0.2, lonDeg: 0.2 })).toBe('good');
  expect(find({ latDeg: 0.5, lonDeg: 0.5 })).toBe('none');
  expect(find({ latDeg: 0.5, lonDeg: 1.5 })).toBe('coarse');
  expect(find({ latDeg: 0.5, lonDeg: 2.5 })).toBe('none');
  expect(find({ latDeg: -0.5, lonDeg: 0.5 })).toBe('none');
});

test('closes a small gap between two charts, and never with the better one', () => {
  const close = (charted: Charted[], stepNm = 0.25) =>
    closeGaps(
      charted,
      charted.map(() => stepNm),
    );
  expect(close(['good', 'none', 'good'])).toEqual(['good', 'good', 'good']);
  expect(close(['good', 'none', 'coarse'])).toEqual(['good', 'coarse', 'coarse']);
  expect(close(['good', 'none', 'none', 'good'])).toEqual(['good', 'none', 'none', 'good']);
  expect(close(['good', 'none', 'none'])).toEqual(['good', 'none', 'none']);
  expect(close(['none', 'good'])).toEqual(['none', 'good']);
  // A slow boat has many points in the same small gap.
  const slow: Charted[] = ['good', 'none', 'none', 'none', 'good'];
  expect(close(slow, 0.02)).toEqual(['good', 'good', 'good', 'good', 'good']);
  expect(close(slow, 0.1)).toEqual(slow);
});

/** Zigzag numbers, as docs/LAND_FILE.md says. */
function signedBytes(value: number): number[] {
  const bytes = [];
  let rest = value < 0 ? -2 * value - 1 : 2 * value;
  for (; rest >= 0x80; rest >>= 7) bytes.push((rest & 0x7f) | 0x80);
  return [...bytes, rest];
}

/** A bank from 24.1 to 24.2 north and 77.9 to 77.8 west. */
function bankFile(): Buffer {
  const corners = square(-77.9, 24.1, -77.8, 24.2).map((corner) =>
    corner.toReversed().map((degrees) => Math.round(degrees * 100_000)),
  );
  const steps = corners.flatMap((corner, i) =>
    corner.map((value, axis) => value - (corners[i - 1]?.[axis] ?? 0)),
  );
  const head = [...Buffer.from('WLND'), 1, ...signedBytes(20), ...signedBytes(-80), 0, 1];
  return gzipSync(Buffer.from([...head, corners.length, ...steps.flatMap(signedBytes)]));
}

function serve(): string[] {
  const asked: string[] = [];
  vi.stubGlobal('fetch', (url: string) => {
    asked.push(url);
    if (url.endsWith('coverage.json')) return Promise.resolve(Response.json(COVERAGE));
    if (url.endsWith('tiles.json')) return Promise.resolve(Response.json(['20_-80']));
    return Promise.resolve(new Response(new Uint8Array(bankFile())));
  });
  return asked;
}

const HOUR_S = 3600;
const at = (latDeg: number, lonDeg: number, hour: number): RoutePoint => ({
  latDeg,
  lonDeg,
  timeUnixS: hour * HOUR_S,
});

test('says how much of a route was not checked, and when the boat is there', async () => {
  serve();
  const route = [at(0.2, 0.5, 0), at(0.2, 1, 3), at(0.2, 2.5, 12)];
  const [report] = await checkDepths({ leastDepth: '6ft', routes: [route], isArea: false });
  expect(report?.coarseChart.share).toBeCloseTo(0.5, 2);
  expect(report?.noChart.share).toBeCloseTo(0.25, 2);
  const [coarse] = report?.coarseChart.stretches ?? [];
  expect((coarse?.from.timeUnixS ?? 0) / HOUR_S).toBeCloseTo(3, 0);
  expect((coarse?.until.timeUnixS ?? 0) / HOUR_S).toBeCloseTo(9, 0);
  expect(report?.banks.share).toBe(0);
});

test('asks for nothing from NOAA’s charts while the depth is off', async () => {
  const asked = serve();
  await checkDepths({ leastDepth: 'off', routes: [[at(0, 0, 0), at(0, 1, 1)]], isArea: false });
  expect(asked.filter((url) => url.includes('noaa'))).toEqual([]);
});

test('sees a bank between two points of a route, and Bermuda', async () => {
  serve();
  const over = [at(24.15, -78, 0), at(24.15, -77.7, 3)];
  const beside = [at(24.3, -78, 0), at(24.3, -77.7, 3)];
  const bermuda = [at(32.5, -64.8, 0), at(33.5, -64.8, 6)];
  const reports = await checkDepths({
    leastDepth: 'off',
    routes: [over, beside, bermuda],
    isArea: false,
  });
  expect(reports[0]?.banks.share).toBeCloseTo(1 / 3, 1);
  expect(reports[0]?.banks.stretches).toHaveLength(1);
  expect(reports.map(({ banks }) => banks.share > 0)).toEqual([true, false, false]);
  expect(reports.map(({ passesBermuda }) => passesBermuda)).toEqual([false, false, true]);
});

test('a boat that hardly moves crosses a bank only if it is on one', async () => {
  serve();
  const drift = (latDeg: number, stepDeg: number) =>
    Array.from({ length: 50 }, (_, i) => at(latDeg, -77.85 + i * stepDeg, i));
  const routes = [drift(24.5, 0.0001), drift(24.5, 0), drift(24.15, 0.0001)];
  const reports = await checkDepths({ leastDepth: 'off', routes, isArea: false });
  expect(reports.map(({ banks }) => banks.stretches.length)).toEqual([0, 0, 1]);
  expect(reports[2]?.banks.share).toBeCloseTo(1);
});

test('counts the places of an area', async () => {
  serve();
  const places = [at(0.2, 0.2, 0), at(0.2, 1.5, 0), at(0.2, 3, 0), at(0.2, 4, 0)];
  const [report] = await checkDepths({ leastDepth: '6ft', routes: [places], isArea: true });
  expect(report).toMatchObject({
    coarseChart: { share: 0.25 },
    noChart: { share: 0.5 },
  });
  const banks = [at(24.15, -77.85, 0), at(24.5, -77.85, 0)];
  const [over] = await checkDepths({ leastDepth: 'off', routes: [banks], isArea: true });
  expect(over?.banks.share).toBe(0.5);
});
