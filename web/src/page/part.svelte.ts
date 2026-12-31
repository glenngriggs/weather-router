import type { Progress, Work } from '../engine/engine';
import { messageOf } from '../warnings/checked';

export type PartState<Value> =
  | { kind: 'idle' }
  | { kind: 'loading'; progress: Progress }
  | { kind: 'done'; value: Value }
  | { kind: 'failed'; problem: string };

const WAITING: Progress = { text: 'Working', share: null };
const STOPPED = 'Stopped, because another route was asked for.';

/** One thing that is worked out after the route, and how far it is. */
export class Part<Value> {
  state = $state.raw<PartState<Value>>({ kind: 'idle' });

  /** Null until it is done. */
  get value(): Value | null {
    return this.state.kind === 'done' ? this.state.value : null;
  }

  /** Never fails. The state then says why. */
  async load(signal: AbortSignal, find: (work: Work) => Promise<Value>): Promise<void> {
    this.state = { kind: 'loading', progress: WAITING };
    const onProgress = (progress: Progress) => {
      if (this.state.kind === 'loading') this.state = { kind: 'loading', progress };
    };
    try {
      this.state = { kind: 'done', value: await find({ signal, onProgress }) };
    } catch (error) {
      const wasStopped = signal.aborted && error === signal.reason;
      this.state = { kind: 'failed', problem: wasStopped ? STOPPED : messageOf(error) };
    }
  }
}
