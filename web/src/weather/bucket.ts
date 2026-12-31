/** Requests to the public Open-Meteo bucket. */

/**
 * Three names of the same bucket. It only speaks HTTP/1.1, where a browser opens at most
 * 6 connections per name. A forecast takes hundreds of small reads, so the number of
 * connections sets the wait.
 */
const BUCKET_HOSTS = [
  'openmeteo.s3.amazonaws.com',
  'openmeteo.s3.us-west-2.amazonaws.com',
  'openmeteo.s3.dualstack.us-west-2.amazonaws.com',
];
const CONNECTIONS_PER_HOST = 6;
const ATTEMPTS = 3;
const WAIT_BEFORE_RETRY_MS = 500;
/** A slow line is fine as long as some bytes keep coming. */
const LONGEST_SILENCE_MS = 20_000;
const HTTP_FIRST_ERROR = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_RANGE_NOT_SATISFIABLE = 416;
const HTTP_SERVER_ERROR = 500;

/** One stored version of a file. The ETag changes when the file is uploaded again. */
export interface FileVersion {
  path: string;
  sizeBytes: number;
  eTag: string;
  modifiedUnixMs: number;
}

export class FileChangedError extends Error {}

const freeHosts = Array.from({ length: CONNECTIONS_PER_HOST }, () => BUCKET_HOSTS).flat();
const waitingForHost: ((host: string) => void)[] = [];

/** Where a person can look at the file or folder. */
export function bucketUrl(path: string): string {
  return `https://${BUCKET_HOSTS[0]}/${path}`;
}

/** Folders directly inside `prefix`, which must end with a slash. */
export async function listFolders(prefix: string): Promise<string[]> {
  const query = new URLSearchParams({ 'list-type': '2', delimiter: '/', prefix });
  const answer = await request(`?${query}`);
  if (answer === null) throw new Error('The Open-Meteo weather bucket was not found.');
  const xml = new TextDecoder().decode(answer.body);
  return [...xml.matchAll(/<CommonPrefixes><Prefix>([^<]+)</g)].flatMap((match) => match[1] ?? []);
}

/** The file as text with its upload time, or null if it does not exist. */
export async function readTextFile(path: string) {
  const answer = await request(path);
  return (
    answer && {
      text: new TextDecoder().decode(answer.body),
      modifiedUnixMs: readModifiedTime(path, answer.headers),
    }
  );
}

/** Size and version of a file, or null if it does not exist. */
export async function findFile(path: string): Promise<FileVersion | null> {
  const answer = await request(path, { method: 'HEAD' });
  if (answer === null) return null;
  const sizeBytes = Number(answer.headers.get('Content-Length'));
  if (sizeBytes === 0) throw new Error(`The weather file ${path} is empty.`);
  return {
    path,
    sizeBytes,
    eTag: readETag(path, answer.headers),
    modifiedUnixMs: readModifiedTime(path, answer.headers),
  };
}

/**
 * Reads part of a file and makes sure it is still the same version. The ETag of the answer
 * is compared here instead of sent as If-Match, which would cost extra requests.
 */
export async function readRange(
  file: FileVersion,
  offset: number,
  sizeBytes: number,
  stop: AbortSignal,
): Promise<Uint8Array> {
  const range = `bytes=${offset}-${offset + sizeBytes - 1}`;
  const answer = await request(file.path, { headers: { Range: range }, signal: stop });
  if (answer === null || readETag(file.path, answer.headers) !== file.eTag) {
    throw new FileChangedError(`The weather file ${file.path} changed while it was read.`);
  }
  if (answer.body.byteLength !== sizeBytes) {
    throw new Error(`Got ${answer.body.byteLength} bytes of ${file.path} instead of ${sizeBytes}.`);
  }
  return new Uint8Array(answer.body);
}

function readETag(path: string, headers: Headers): string {
  const eTag = headers.get('ETag');
  if (eTag === null) throw new Error(`The server sent no version tag for ${path}.`);
  return eTag;
}

function readModifiedTime(path: string, headers: Headers): number {
  const time = Date.parse(headers.get('Last-Modified') ?? '');
  if (Number.isNaN(time)) throw new Error(`The server sent no upload time for ${path}.`);
  return time;
}

interface Answer {
  status: number;
  headers: Headers;
  body: ArrayBuffer;
}

/**
 * Sends one request when a connection is free. Returns null if the file, or the part of it
 * that was asked for, does not exist.
 */
async function request(path: string, init: RequestInit = {}): Promise<Answer | null> {
  init.signal?.throwIfAborted();
  const host = freeHosts.pop() ?? (await new Promise<string>((use) => waitingForHost.push(use)));
  try {
    const answer = await fetchWithRetries(host, path, init);
    if ([HTTP_NOT_FOUND, HTTP_RANGE_NOT_SATISFIABLE].includes(answer.status)) return null;
    if (answer.status >= HTTP_FIRST_ERROR) {
      throw new Error(`The weather server answered ${answer.status} for ${path}.`);
    }
    return answer;
  } finally {
    const next = waitingForHost.shift();
    if (next) next(host);
    else freeHosts.push(host);
  }
}

/** Every try after the first goes to the next host name, in case only one of them has trouble. */
async function fetchWithRetries(
  firstHost: string,
  path: string,
  init: RequestInit,
): Promise<Answer> {
  for (let attempt = 1; ; attempt++) {
    init.signal?.throwIfAborted();
    const hostNumber = (BUCKET_HOSTS.indexOf(firstHost) + attempt - 1) % BUCKET_HOSTS.length;
    try {
      const answer = await fetchOnce(`https://${BUCKET_HOSTS[hostNumber]}/${path}`, init);
      if (answer.status < HTTP_SERVER_ERROR || attempt === ATTEMPTS) return answer;
    } catch (error) {
      init.signal?.throwIfAborted();
      if (attempt === ATTEMPTS) {
        throw new Error(`Could not reach the weather server for ${path}.`, { cause: error });
      }
    }
    await new Promise((resolve) => setTimeout(resolve, WAIT_BEFORE_RETRY_MS * attempt));
  }
}

async function fetchOnce(url: string, init: RequestInit): Promise<Answer> {
  const silence = new AbortController();
  const giveUp = () => {
    silence.abort(new Error(`The weather server sent nothing for ${LONGEST_SILENCE_MS} ms.`));
  };
  let timer = setTimeout(giveUp, LONGEST_SILENCE_MS);
  const restartTimer = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(bytes, controller) {
      clearTimeout(timer);
      timer = setTimeout(giveUp, LONGEST_SILENCE_MS);
      controller.enqueue(bytes);
    },
  });
  try {
    const { status, headers, body } = await fetch(url, {
      ...init,
      // The browser's own cache makes requests for one file wait for each other, and it could
      // return a piece of an older version.
      cache: 'no-store',
      signal: AbortSignal.any([silence.signal, ...(init.signal ? [init.signal] : [])]),
    });
    const bytes = await new Response(body?.pipeThrough(restartTimer)).arrayBuffer();
    return { status, headers, body: bytes };
  } finally {
    clearTimeout(timer);
  }
}
