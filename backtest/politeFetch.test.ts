import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makePoliteFetch } from './politeFetch.ts';

const FILE = 'https://example.org/file';
const CONTENT = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

/** A server that has one file. It keeps the ranges it was asked for. */
function server(status = 206) {
  const asked: string[] = [];
  const agents: (string | null)[] = [];
  let open = 0;
  let mostOpen = 0;
  const fetchFile = async (_: unknown, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    const range = headers.get('Range') ?? '';
    asked.push(range);
    agents.push(headers.get('User-Agent'));
    mostOpen = Math.max(mostOpen, ++open);
    await new Promise((resolve) => setTimeout(resolve, 5));
    open--;
    const [first = 0, last = 0] = range.replace('bytes=', '').split('-').map(Number);
    return new Response(CONTENT.slice(first, last + 1), { status });
  };
  return { fetch: fetchFile as typeof fetch, asked, agents, mostOpen: () => mostOpen };
}

function refuse(problem: string): never {
  throw new Error(problem);
}

async function read(politeFetch: typeof fetch, first: number, last: number): Promise<number[]> {
  const answer = await politeFetch(FILE, { headers: { Range: `bytes=${first}-${last}` } });
  return [...new Uint8Array(await answer.arrayBuffer())];
}

void test('requests go out one at a time', async () => {
  const { fetch, asked, agents, mostOpen } = server();
  const polite = makePoliteFetch(fetch, refuse);
  const parts = await Promise.all([read(polite.fetch, 0, 1), read(polite.fetch, 5, 6)]);
  assert.deepEqual(parts, [
    [0, 1],
    [5, 6],
  ]);
  assert.equal(asked.length, 2);
  assert.equal(mostOpen(), 1);
  assert.deepEqual(agents, ['weather-router/0.1', 'weather-router/0.1']);
});

void test('a longer read answers the next piece without a request', async () => {
  const { fetch, asked } = server();
  const polite = makePoliteFetch(fetch, refuse);
  polite.setReadAhead(8);
  assert.deepEqual(await read(polite.fetch, 1, 2), [1, 2]);
  assert.deepEqual(await read(polite.fetch, 4, 8), [4, 5, 6, 7, 8]);
  assert.deepEqual(asked, ['bytes=1-8']);
  assert.deepEqual(await read(polite.fetch, 8, 9), [8, 9]);
  assert.equal(asked.length, 2);
});

void test('a server that says no is reported', async () => {
  const polite = makePoliteFetch(server(429).fetch, refuse);
  await assert.rejects(read(polite.fetch, 0, 1), /example.org answered 429 for \/file/);
});
