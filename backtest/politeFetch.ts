/**
 * A fetch that asks a server for one thing at a time, with a pause in between, and that stops the
 * whole program when a server says no.
 *
 * The site reads a file in thousands of small pieces side by side. Here each piece brings the bytes
 * after it along, so that the pieces next to it need no request of their own.
 */

const USER_AGENT = 'weather-router/0.1';
const PAUSE_MS = 50;
/** Forbidden, too many requests, and what Amazon answers when it wants fewer of them. */
const REFUSALS = [403, 429, 503];
const PARTIAL_CONTENT = 206;
const KEPT_PIECES = 64;

interface Piece {
  path: string;
  start: number;
  bytes: Uint8Array<ArrayBuffer>;
  headers: Headers;
}

export interface PoliteFetch {
  fetch: typeof fetch;
  /** How many bytes each read takes at least, from now on. */
  setReadAhead: (bytes: number) => void;
}

export function makePoliteFetch(
  realFetch: typeof fetch,
  onRefusal: (problem: string) => never,
): PoliteFetch {
  let readAheadBytes = 0;
  let lastInLine: Promise<unknown> = Promise.resolve();
  const pieces: Piece[] = [];

  async function ask(url: URL, init: RequestInit): Promise<Response> {
    const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init.headers).get('Range') ?? '');
    if (range === null) return send(url, init);
    const [start, end] = [Number(range[1]), Number(range[2]) + 1];
    let piece = pieces.find((it) => holds(it, url.pathname, start, end));
    if (piece === undefined) {
      const last = Math.max(end, start + readAheadBytes) - 1;
      const answer = await send(url, {
        ...init,
        headers: {
          ...Object.fromEntries(new Headers(init.headers)),
          range: `bytes=${start}-${last}`,
        },
      });
      if (answer.status !== PARTIAL_CONTENT) return answer;
      const bytes = new Uint8Array(await answer.arrayBuffer());
      piece = { path: url.pathname, start, bytes, headers: answer.headers };
      pieces.push(piece);
      if (pieces.length > KEPT_PIECES) pieces.shift();
    }
    const wanted = piece.bytes.slice(start - piece.start, end - piece.start);
    return new Response(wanted, { status: PARTIAL_CONTENT, headers: piece.headers });
  }

  async function send(url: URL, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('User-Agent', USER_AGENT);
    try {
      const answer = await realFetch(url, { ...init, headers });
      if (REFUSALS.includes(answer.status)) {
        onRefusal(`${url.host} answered ${answer.status} for ${url.pathname}`);
      }
      return answer;
    } finally {
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
  }

  return {
    fetch: (input, init = {}) => {
      const url = new URL(input instanceof Request ? input.url : input);
      const answer = lastInLine.then(() => ask(url, init));
      lastInLine = answer.catch(() => undefined);
      return answer;
    },
    setReadAhead: (bytes) => {
      readAheadBytes = bytes;
    },
  };
}

function holds(piece: Piece, path: string, start: number, end: number): boolean {
  return piece.path === path && piece.start <= start && end <= piece.start + piece.bytes.length;
}
