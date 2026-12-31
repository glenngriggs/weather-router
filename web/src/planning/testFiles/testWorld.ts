/** An open sea around 0, 0 with made up wind, and web workers that run in the test itself. */

import { readFileSync } from 'node:fs';
import { vi } from 'vitest';
import type { WorkerCalls, WorkerMessage, WorkerRequest } from '../../engine/engine';
import type { LoadedWind } from '../../weather/bestWind';
import { fileVariable, packWindFile, toFileInteger } from '../../weather/windFile';

export const HOUR_S = 3600;
const KN_PER_M_PER_S = HOUR_S / 1852;
const [ROWS, COLUMNS, STEP_DEG, EVERY_HOURS, STEPS] = [33, 41, 0.5, 3, 41];
const [SOUTH_DEG, WEST_DEG] = [-8, -8];

/** Knots, and degrees from true north. */
export interface TestWind {
  speedKn: number;
  fromDeg: number;
}

/** A wind file for 8 S to 8 N and 8 W to 12 E, with 5 days from the start of the run. */
export async function makeWind(
  runTimeUnixS: number,
  windAt: (place: { latDeg: number; lonDeg: number; hour: number }) => TestWind,
): Promise<Uint8Array<ArrayBuffer>> {
  const u = new Int16Array(ROWS * COLUMNS * STEPS);
  const v = new Int16Array(u.length);
  for (let i = 0; i < u.length; i++) {
    const { speedKn, fromDeg } = windAt({
      latDeg: SOUTH_DEG + (Math.floor(i / COLUMNS) % ROWS) * STEP_DEG,
      lonDeg: WEST_DEG + (i % COLUMNS) * STEP_DEG,
      hour: Math.floor(i / (ROWS * COLUMNS)) * EVERY_HOURS,
    });
    const fromRad = (fromDeg * Math.PI) / 180;
    u[i] = toFileInteger((-speedKn / KN_PER_M_PER_S) * Math.sin(fromRad));
    v[i] = toFileInteger((-speedKn / KN_PER_M_PER_S) * Math.cos(fromRad));
  }
  const validTimesUnixS = Array.from(
    { length: STEPS },
    (_, step) => runTimeUnixS + step * EVERY_HOURS * HOUR_S,
  );
  const file = await packWindFile({
    model: 'ECMWF',
    source: 'made up',
    runTimeUnixS,
    modelLastTimeUnixS: validTimesUnixS.at(-1) ?? 0,
    validTimesUnixS,
    windAxes: 'true_north',
    grid: {
      kind: 'lat_lon',
      first_lat_deg: SOUTH_DEG,
      lat_step_deg: STEP_DEG,
      first_lon_deg: WEST_DEG,
      lon_step_deg: STEP_DEG,
      model_rows: ROWS,
      model_columns: COLUMNS,
      wraps: false,
      crop: { first_row: 0, first_column: 0, rows: ROWS, columns: COLUMNS },
    },
    variables: [fileVariable('wind_u', 'm/s', u), fileVariable('wind_v', 'm/s', v)],
  });
  if (!file) throw new Error('This wind has no values.');
  return file;
}

export function loaded(
  model: string,
  timeUnixS: number,
  file: Uint8Array<ArrayBuffer>,
): LoadedWind {
  return { files: [file], runs: [{ model, timeUnixS }], notices: [] };
}

/** Makes this speed at every angle from 40 degrees and in every wind up to 60 kn. */
export function steadyBoat(speedKn: number): string {
  const angles_deg = [40, 90, 140, 180];
  // A hair faster in the middle, because a table needs a best angle upwind and downwind.
  const speeds_kn = [speedKn, speedKn, speedKn, speedKn * 0.7];
  const speeds = [2, 60].map((wind_kn) => ({ wind_kn, angles_deg, speeds_kn }));
  return JSON.stringify({ name: 'Steady', tack_cost_s: 0, gybe_cost_s: 0, speeds });
}

/** Serves the engine and an empty list of land tiles. */
export function serveOpenSea(): void {
  vi.stubGlobal('fetch', (url: string) => {
    if (url.endsWith('tiles.json')) return Promise.resolve(new Response('[]'));
    const path = url.replace(/^\/(weather-router\/)?/, '');
    const headers = { 'Content-Type': 'application/wasm' };
    return Promise.resolve(new Response(readFileSync(path), { headers }));
  });
}

/** What the worker script sees as its own global. It puts its `onmessage` there once. */
const page: { postMessage: (message: WorkerMessage) => void; onmessage?: (e: object) => void } = {
  postMessage: () => undefined,
};

/**
 * Runs the real worker script. All fake workers share it and its engine, so they take turns, and
 * the page has to believe in two cores, which leaves it one engine.
 */
export async function startWorkers(): Promise<void> {
  vi.stubGlobal('self', page);
  vi.stubGlobal('navigator', { hardwareConcurrency: 2 });
  await import('../../engine/worker');
  let turn: Promise<unknown> = Promise.resolve();

  vi.stubGlobal(
    'Worker',
    class {
      onmessage: ((event: { data: WorkerMessage }) => void) | null = null;
      isClosed = false;

      postMessage(request: WorkerRequest): void {
        const data = structuredClone(request);
        // A full search takes 4 times as long, and these tests are about what comes around it.
        if (data.name === 'findRoutes') {
          const { requests } = data.input as WorkerCalls['findRoutes']['input'];
          for (const route of requests) route.isQuick = true;
        }
        turn = turn.then(
          () =>
            new Promise<void>((done) => {
              if (this.isClosed) {
                done();
                return;
              }
              page.postMessage = (message) => {
                if (!this.isClosed) this.onmessage?.({ data: structuredClone(message) });
                if (message.kind !== 'progress') done();
              };
              page.onmessage?.({ data });
            }),
        );
      }

      terminate(): void {
        this.isClosed = true;
      }
    },
  );
}
