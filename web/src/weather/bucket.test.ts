import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openMeteoBucket } from './bucket';

const HEADERS = { ETag: '"1"', 'Last-Modified': 'Wed, 30 Dec 2026 12:00:00 GMT' };

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A line that sends one letter every `secondsApart`, until the request is given up. */
function slowAnswer(letters: string, secondsApart: number, signal: AbortSignal): Response {
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      signal.addEventListener('abort', () => {
        controller.error(signal.reason);
      });
      for (const letter of letters) {
        await new Promise((resolve) => setTimeout(resolve, secondsApart * 1000));
        if (signal.aborted) return;
        controller.enqueue(new TextEncoder().encode(letter));
      }
      controller.close();
    },
  });
  return new Response(body, { headers: HEADERS });
}

function stubFetch(answer: (url: string, signal: AbortSignal) => Response): void {
  vi.stubGlobal('fetch', (url: string, init: { signal: AbortSignal }) =>
    Promise.resolve().then(() => answer(url, init.signal)),
  );
}

describe('requests to the bucket', () => {
  it('waits for a slow line as long as bytes keep coming', async () => {
    stubFetch((_, signal) => slowAnswer('slowly', 15, signal));
    const reading = openMeteoBucket.readTextFile('meta.json');
    await vi.advanceTimersByTimeAsync(6 * 15_000);
    expect((await reading)?.text).toBe('slowly');
  });

  it('gives up on a line that went silent', async () => {
    stubFetch((_, signal) => slowAnswer('ab', 25, signal));
    const reading = expect(openMeteoBucket.readTextFile('meta.json')).rejects.toThrow(
      'Could not reach',
    );
    await vi.advanceTimersByTimeAsync(70_000);
    await reading;
  });

  it('uses another host name for each try', async () => {
    const hosts: string[] = [];
    stubFetch((url) => {
      hosts.push(new URL(url).host);
      throw new TypeError('Failed to fetch');
    });
    const finding = expect(openMeteoBucket.findFile('u.om')).rejects.toThrow('Could not reach');
    await vi.advanceTimersByTimeAsync(5_000);
    await finding;
    expect(new Set(hosts).size).toBe(3);
  });
});
