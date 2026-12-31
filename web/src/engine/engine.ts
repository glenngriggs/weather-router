/** The one way the interface talks to the routing engine. The work happens in a web worker. */

import type { Position } from '../position';
import type { LoadedWind } from '../weather/bestWind';

export interface RouteRequest {
  start: Position;
  finish: Position;
  departureUnixS: number;
  boatJson: string;
  limits: Limits;
}

/** A limit that is null never stops the boat. */
export interface Limits {
  windKn: number | null;
  /** Compared with the gust, or with the wind where that is stronger. */
  gustKn: number | null;
  waveHeightM: number | null;
  windOnTheBowKn: number | null;
  wavesOnTheBowM: number | null;
  wavesFromBehindM: number | null;
}

export type Limit =
  'wind' | 'gust' | 'waveHeight' | 'windOnTheBow' | 'wavesOnTheBow' | 'wavesFromBehind';

/** Where a route goes past a limit for the first time, because no route was found that keeps it. */
export interface BrokenLimit extends Position {
  limit: Limit;
  timeUnixS: number;
  value: number;
  allowed: number;
}

/** The first place where the forecast has no gust or no waves to compare with a limit. */
export interface UncheckedLimit extends Position {
  limit: Limit;
  timeUnixS: number;
}

export interface TrackPoint extends Position {
  timeUnixS: number;
  headingDeg: number;
  speedKn: number;
  windKn: number;
  windFromDeg: number;
  gustKn: number | null;
  /** Null where the current is not known. The boat is then sailed without one. */
  current: { speedKn: number; toDeg: number } | null;
  waves: { heightM: number; periodS: number; fromDeg: number } | null;
}

export interface RouteAnswer {
  finishUnixS: number;
  track: TrackPoint[];
  brokenLimits: BrokenLimit[];
  uncheckedLimits: UncheckedLimit[];
  runs: LoadedWind['runs'];
  notices: string[];
  /** Time spent on the search itself, without loading. */
  searchMs: number;
}

export type WorkerMessage =
  | { kind: 'progress'; text: string }
  | { kind: 'answer'; answer: RouteAnswer }
  | { kind: 'error'; text: string };

export function findRoute(
  request: RouteRequest,
  onProgress: (text: string) => void,
): Promise<RouteAnswer> {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const answer = new Promise<RouteAnswer>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
      if (data.kind === 'progress') onProgress(data.text);
      if (data.kind === 'answer') resolve(data.answer);
      if (data.kind === 'error') reject(new Error(data.text));
    };
    worker.onerror = (event) => {
      // There is no message if the script itself did not load.
      const reason = event.message || 'it could not be loaded. Reload the page.';
      reject(new Error(`The router stopped: ${reason}`));
    };
  });
  worker.postMessage(request);
  return answer.finally(() => {
    worker.terminate();
  });
}
