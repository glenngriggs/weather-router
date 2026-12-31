/** Requests to the public weather buckets. */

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

export class Bucket {
  /**
   * Three names of the same bucket. It only speaks HTTP/1.1, where a browser opens at most
   * 6 connections per name. A forecast takes hundreds of small reads, so the number of
   * connections sets the wait.
   */
  private readonly hosts: string[];
  private readonly freeHosts: string[];
  private readonly waitingForHost: ((host: string) => void)[] = [];

  constructor(name: string, region: string) {
    this.hosts = [
      `${name}.s3.amazonaws.com`,
      `${name}.s3.${region}.amazonaws.com`,
      `${name}.s3.dualstack.${region}.amazonaws.com`,
    ];
    this.freeHosts = Array.from({ length: CONNECTIONS_PER_HOST }, () => this.hosts).flat();
  }

  /** Where a person can look at the file or folder. */
  url(path: string): string {
    return `https://${this.hosts[0]}/${path}`;
  }

  /** Folders directly inside `prefix`, which must end with a slash. */
  async listFolders(prefix: string): Promise<string[]> {
    const xml = await this.list(new URLSearchParams({ delimiter: '/', prefix }));
    return [...xml.matchAll(/<CommonPrefixes><Prefix>([^<]+)</g)].flatMap(
      (match) => match[1] ?? [],
    );
  }

  /** The files whose path starts with `prefix`. The server names at most 1000. */
  async listFiles(prefix: string): Promise<FileVersion[]> {
    const xml = await this.list(new URLSearchParams({ prefix }));
    return [...xml.matchAll(/<Contents>.*?<\/Contents>/gs)].map(([entry]) => {
      const read = (tag: string) => new RegExp(`<${tag}>([^<]+)<`).exec(entry)?.[1] ?? '';
      return {
        path: read('Key'),
        sizeBytes: Number(read('Size')),
        eTag: read('ETag').replaceAll('&quot;', '"'),
        modifiedUnixMs: Date.parse(read('LastModified')),
      };
    });
  }

  /** The file as text with its upload time, or null if it does not exist. */
  async readTextFile(path: string) {
    const answer = await this.request(path);
    return (
      answer && {
        text: new TextDecoder().decode(answer.body),
        modifiedUnixMs: readModifiedTime(path, answer.headers),
      }
    );
  }

  /** Size and version of a file, or null if it does not exist. */
  async findFile(path: string): Promise<FileVersion | null> {
    const answer = await this.request(path, { method: 'HEAD' });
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
  async readRange(
    file: FileVersion,
    offset: number,
    sizeBytes: number,
    stop: AbortSignal,
  ): Promise<Uint8Array<ArrayBuffer>> {
    const range = `bytes=${offset}-${offset + sizeBytes - 1}`;
    const answer = await this.request(file.path, { headers: { Range: range }, signal: stop });
    if (answer === null || readETag(file.path, answer.headers) !== file.eTag) {
      throw new FileChangedError(`The weather file ${file.path} changed while it was read.`);
    }
    if (answer.body.byteLength !== sizeBytes) {
      throw new Error(
        `Got ${answer.body.byteLength} bytes of ${file.path} instead of ${sizeBytes}.`,
      );
    }
    return new Uint8Array(answer.body);
  }

  private async list(query: URLSearchParams): Promise<string> {
    const answer = await this.request(`?list-type=2&${query}`);
    if (answer === null) throw new Error('The weather bucket was not found.');
    return new TextDecoder().decode(answer.body);
  }

  /**
   * Sends one request when a connection is free. Returns null if the file, or the part of it
   * that was asked for, does not exist.
   */
  private async request(path: string, init: RequestInit = {}): Promise<Answer | null> {
    init.signal?.throwIfAborted();
    const host =
      this.freeHosts.pop() ?? (await new Promise<string>((use) => this.waitingForHost.push(use)));
    try {
      const answer = await this.fetchWithRetries(host, path, init);
      if ([HTTP_NOT_FOUND, HTTP_RANGE_NOT_SATISFIABLE].includes(answer.status)) return null;
      if (answer.status >= HTTP_FIRST_ERROR) {
        throw new Error(`The weather server answered ${answer.status} for ${path}.`);
      }
      return answer;
    } finally {
      const next = this.waitingForHost.shift();
      if (next) next(host);
      else this.freeHosts.push(host);
    }
  }

  /** Every try after the first goes to the next host name, in case only one has trouble. */
  private async fetchWithRetries(
    firstHost: string,
    path: string,
    init: RequestInit,
  ): Promise<Answer> {
    for (let attempt = 1; ; attempt++) {
      init.signal?.throwIfAborted();
      const hostNumber = (this.hosts.indexOf(firstHost) + attempt - 1) % this.hosts.length;
      try {
        const answer = await fetchOnce(`https://${this.hosts[hostNumber]}/${path}`, init);
        if (answer.status < HTTP_SERVER_ERROR || attempt === ATTEMPTS) return answer;
      } catch (error) {
        init.signal?.throwIfAborted();
        if (attempt === ATTEMPTS) {
          throw new Error(
            'Could not reach the weather server. Check your connection and try again.',
            { cause: error },
          );
        }
      }
      await new Promise((resolve) => setTimeout(resolve, WAIT_BEFORE_RETRY_MS * attempt));
    }
  }
}

export const openMeteoBucket = new Bucket('openmeteo', 'us-west-2');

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
