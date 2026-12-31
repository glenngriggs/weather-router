/**
 * Finds the pieces of an array in an Icechunk store, version 2. The chain is: the repo file names
 * the newest snapshot, a snapshot lists the arrays with their manifests, and a manifest says in
 * which file each chunk is. Only the repo file ever changes. Source for the layout and the
 * field numbers: https://icechunk.io/en/stable/reference/spec/
 */

import { FileChangedError, type Bucket, type FileVersion } from '../weather/bucket';
import { unpackZstandard } from './blosc';
import { FlatTable } from './flatTable';

/** Where a chunk is. Very small ones are inside the manifest. */
export type StoredChunk =
  { inline: Uint8Array } | { path: string; offset: number; sizeBytes: number };

export interface StoredArray {
  /** The content of its zarr.json. */
  metadata: unknown;
  /** The position counts chunks along each dimension, such as 2267/0/0/1/3. Null if not stored. */
  findChunk: (position: string) => StoredChunk | null;
}

const MAGIC = 'ICE🧊CHUNK';
const VERSION_AT = 36;
const KIND_AT = 37;
const COMPRESSION_AT = 38;
const HEADER_BYTES = 39;
const NEWEST_KNOWN_VERSION = 2;
const ZSTANDARD = 1;
const KINDS = { snapshot: 1, manifest: 2, repo: 6 } as const;

const FILE_ID_BYTES = 12;
const NODE_ID_BYTES = 8;
const BRANCH = 'main';
const READS_BEFORE_GIVING_UP = 3;

/** The numbers of the fields in each table. */
const REPO = { branches: 2, snapshots: 4 };
const BRANCH_ENTRY = { name: 0, snapshotNumber: 1 };
const SNAPSHOT_ENTRY = { id: 0 };
const SNAPSHOT = { nodes: 2 };
const NODE = { id: 0, path: 1, metadata: 2, array: 4 };
const ARRAY = { manifests: 2 };
const MANIFEST_ENTRY = { id: 0 };
const MANIFEST = { arrays: 1 };
const ARRAY_CHUNKS = { nodeId: 0, chunks: 1 };
const CHUNK = { position: 0, inline: 1, offset: 2, sizeBytes: 3, id: 4 };

export class IcechunkStore {
  private constructor(
    private readonly bucket: Bucket,
    /** Ends with a slash. */
    private readonly folder: string,
    private readonly nodes: FlatTable[],
  ) {}

  static async open(bucket: Bucket, folder: string): Promise<IcechunkStore> {
    const repo = await readRepoFile(bucket, `${folder}repo`);
    const main = repo.tables(REPO.branches).find((it) => it.text(BRANCH_ENTRY.name) === BRANCH);
    const entry = main && repo.tables(REPO.snapshots)[main.uint32(BRANCH_ENTRY.snapshotNumber)];
    if (!entry) throw new Error('The ensemble store does not name its newest version.');
    const name = fileName(entry.fixedBytes(SNAPSHOT_ENTRY.id, FILE_ID_BYTES));
    const snapshot = await readIndexFile(bucket, `${folder}snapshots/${name}`, 'snapshot');
    return new IcechunkStore(bucket, folder, snapshot.tables(SNAPSHOT.nodes));
  }

  /** Where a person can look for the store. */
  get url(): string {
    return this.bucket.url(this.folder);
  }

  async findArray(name: string): Promise<StoredArray> {
    const node = this.nodes.find((it) => it.text(NODE.path) === `/${name}`);
    if (!node) throw new Error(`The ensemble store has no ${name}.`);
    const manifests = await Promise.all(
      (node.table(NODE.array)?.tables(ARRAY.manifests) ?? []).map((entry) => {
        const manifestName = fileName(entry.fixedBytes(MANIFEST_ENTRY.id, FILE_ID_BYTES));
        return readIndexFile(this.bucket, `${this.folder}manifests/${manifestName}`, 'manifest');
      }),
    );
    const nodeId = fileName(node.fixedBytes(NODE.id, NODE_ID_BYTES));
    const chunks = new Map(
      manifests
        .flatMap((manifest) => manifest.tables(MANIFEST.arrays))
        .filter((it) => fileName(it.fixedBytes(ARRAY_CHUNKS.nodeId, NODE_ID_BYTES)) === nodeId)
        .flatMap((it) => it.tables(ARRAY_CHUNKS.chunks))
        .map((chunk) => [chunk.uint32s(CHUNK.position).join('/'), chunk]),
    );
    return {
      metadata: JSON.parse(node.text(NODE.metadata)),
      findChunk: (position) => {
        const chunk = chunks.get(position);
        return chunk ? this.locate(chunk) : null;
      },
    };
  }

  /** The exact version of a file, which `readRange` of the bucket asks for. */
  findFile(path: string): Promise<FileVersion> {
    return requireFile(this.bucket, path);
  }

  readRange(file: FileVersion, offset: number, sizeBytes: number, stop: AbortSignal) {
    return this.bucket.readRange(file, offset, sizeBytes, stop);
  }

  private locate(chunk: FlatTable): StoredChunk {
    const inline = chunk.bytes(CHUNK.inline);
    if (inline.length > 0) return { inline };
    const id = chunk.fixedBytes(CHUNK.id, FILE_ID_BYTES);
    if (id.length === 0) throw new Error('The ensemble store keeps its values somewhere else now.');
    return {
      path: `${this.folder}chunks/${fileName(id)}`,
      offset: chunk.uint64(CHUNK.offset),
      sizeBytes: chunk.uint64(CHUNK.sizeBytes),
    };
  }
}

/** While a run is being added, this file changes every few seconds. */
async function readRepoFile(bucket: Bucket, path: string): Promise<FlatTable> {
  for (let read = 1; ; read++) {
    try {
      return await readIndexFile(bucket, path, 'repo');
    } catch (error) {
      if (!(error instanceof FileChangedError) || read === READS_BEFORE_GIVING_UP) throw error;
    }
  }
}

async function readIndexFile(
  bucket: Bucket,
  path: string,
  kind: keyof typeof KINDS,
): Promise<FlatTable> {
  const file = await requireFile(bucket, path);
  const bytes = await bucket.readRange(file, 0, file.sizeBytes, new AbortController().signal);
  const magic = new TextEncoder().encode(MAGIC);
  if (!magic.every((byte, i) => byte === bytes[i]) || bytes[KIND_AT] !== KINDS[kind]) {
    throw new Error(`The file ${path} is not the ${kind} of an ensemble store.`);
  }
  if ((bytes[VERSION_AT] ?? Infinity) > NEWEST_KNOWN_VERSION) {
    throw new Error('The ensemble store has a new form that this site cannot read yet.');
  }
  const content = bytes.subarray(HEADER_BYTES);
  return FlatTable.root(
    bytes[COMPRESSION_AT] === ZSTANDARD ? await unpackZstandard(content) : content,
  );
}

async function requireFile(bucket: Bucket, path: string): Promise<FileVersion> {
  const file = await bucket.findFile(path);
  if (file === null) throw new Error(`The ensemble store has no file ${path}.`);
  return file;
}

/** Files are named after their number in Crockford's base 32, without padding signs. */
function fileName(id: Uint8Array): string {
  const digits = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const bits = Array.from(id, (byte) => byte.toString(2).padStart(8, '0')).join('');
  return (bits.match(/.{1,5}/g) ?? [])
    .map((five) => digits.charAt(parseInt(five.padEnd(5, '0'), 2)))
    .join('');
}
