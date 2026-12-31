import { readFileSync } from 'node:fs';

interface StoredFile {
  body: Uint8Array<ArrayBuffer>;
  eTag: string;
  modified: string;
}

/** Answers the requests the reader makes, from memory. */
export class FakeBucket {
  private readonly files = new Map<string, StoredFile>();
  private uploads = 0;
  /** Called before each answer, so that a test can change files, wait or fail during a read. */
  beforeAnswer: (path: string, range: string | null) => void | Promise<void> = () => undefined;

  upload(path: string, content: string | Uint8Array<ArrayBuffer>): void {
    this.uploads++;
    this.files.set(path, {
      body: typeof content === 'string' ? new TextEncoder().encode(content) : content,
      eTag: `"version-${this.uploads}"`,
      modified: new Date(Date.UTC(2026, 11, 30, 18, 0, this.uploads)).toUTCString(),
    });
  }

  uploadTestFile(path: string, name: string): void {
    this.upload(path, new Uint8Array(readFileSync(new URL(`${name}.om`, import.meta.url))));
  }

  fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const { pathname, searchParams } = new URL(url);
    const prefix = searchParams.get('prefix');
    if (prefix !== null) {
      const isForFolders = searchParams.get('delimiter') === '/';
      return new Response(isForFolders ? this.listFolders(prefix) : this.listFiles(prefix));
    }

    const path = pathname.slice(1);
    const range = new Headers(init.headers).get('Range');
    await this.beforeAnswer(path, range);
    const file = this.files.get(path);
    if (!file) return new Response(null, { status: 404 });
    const [start = 0, end = file.body.length - 1] = range?.match(/\d+/g)?.map(Number) ?? [];
    if (start >= file.body.length) return new Response(null, { status: 416 });
    const body = file.body.slice(start, end + 1);
    const headers = {
      ETag: file.eTag,
      'Last-Modified': file.modified,
      'Content-Length': String(body.length),
    };
    return new Response(init.method === 'HEAD' ? null : body, { headers });
  };

  private listFiles(prefix: string): string {
    return [...this.files]
      .filter(([path]) => path.startsWith(prefix))
      .map(
        ([path, { body, eTag, modified }]) =>
          `<Contents><Key>${path}</Key><LastModified>${new Date(modified).toISOString()}</LastModified>` +
          `<ETag>${eTag.replaceAll('"', '&quot;')}</ETag><Size>${body.length}</Size></Contents>`,
      )
      .join('');
  }

  private listFolders(prefix: string): string {
    const inside = [...this.files.keys()].filter((path) => path.startsWith(prefix));
    const folders = new Set(
      inside.map((path) => prefix + path.slice(prefix.length).replace(/\/.*/, '/')),
    );
    return [...folders]
      .map((folder) => `<CommonPrefixes><Prefix>${folder}</Prefix></CommonPrefixes>`)
      .join('');
  }
}
