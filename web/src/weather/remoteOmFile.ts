import type { OmFileReaderBackend } from '@openmeteo/file-reader';
import { openMeteoBucket, type FileVersion } from './bucket';

/** Large enough to hold the names, the times and the index of an HRRR file in one read. */
const BLOCK_BYTES = 65_536;

/**
 * Lets the Open-Meteo file reader read one version of a file in the bucket.
 *
 * The reader asks for two kinds of bytes. Wind values are announced first through
 * `collectPrefetchTasks` and are fetched as exactly those bytes, side by side. The names,
 * times and index near the end of the file are many tiny reads, one after another, so
 * those come out of larger blocks.
 */
export class RemoteOmFile implements OmFileReaderBackend {
  private readonly file: FileVersion;
  private readonly stop: AbortSignal;
  private readonly blockBytes: number;
  private readonly announced = new Map<string, Promise<Uint8Array>>();
  private readonly blocks = new Map<number, Promise<Uint8Array>>();

  constructor(file: FileVersion, stop: AbortSignal, blockBytes = BLOCK_BYTES) {
    this.file = file;
    this.stop = stop;
    this.blockBytes = blockBytes;
  }

  count(): Promise<number> {
    return Promise.resolve(this.file.sizeBytes);
  }

  collectPrefetchTasks(offset: number, sizeBytes: number): Promise<(() => Promise<void>)[]> {
    const fetchPiece = async () => {
      const piece = openMeteoBucket.readRange(this.file, offset, sizeBytes, this.stop);
      this.announced.set(pieceKey(offset, sizeBytes), piece);
      await piece;
    };
    return Promise.resolve([fetchPiece]);
  }

  async getBytes(offset: number, sizeBytes: number): Promise<Uint8Array> {
    const key = pieceKey(offset, sizeBytes);
    const piece = this.announced.get(key);
    // Wind values are decoded once. Keeping them would hold the whole download in memory.
    this.announced.delete(key);
    return piece ?? this.readFromBlocks(offset, sizeBytes);
  }

  close(): Promise<void> {
    this.announced.clear();
    this.blocks.clear();
    return Promise.resolve();
  }

  private async readFromBlocks(offset: number, sizeBytes: number): Promise<Uint8Array> {
    // Blocks are counted from the end of the file, because that is where the index is.
    const fromEnd = this.file.sizeBytes - offset;
    const lastBlock = Math.floor((fromEnd - 1) / this.blockBytes);
    const firstBlock = Math.floor((fromEnd - sizeBytes) / this.blockBytes);
    const numbers = Array.from({ length: lastBlock - firstBlock + 1 }, (_, i) => lastBlock - i);
    const blocks = await Promise.all(numbers.map((number) => this.readBlock(number)));

    const joined = new Uint8Array(blocks.reduce((sum, block) => sum + block.length, 0));
    let position = 0;
    for (const block of blocks) {
      joined.set(block, position);
      position += block.length;
    }
    const start = offset - this.blockStart(lastBlock);
    return joined.subarray(start, start + sizeBytes);
  }

  private blockStart(number: number): number {
    return Math.max(0, this.file.sizeBytes - (number + 1) * this.blockBytes);
  }

  private readBlock(number: number): Promise<Uint8Array> {
    let block = this.blocks.get(number);
    if (block === undefined) {
      const start = this.blockStart(number);
      const end = this.file.sizeBytes - number * this.blockBytes;
      block = openMeteoBucket.readRange(this.file, start, end - start, this.stop);
      this.blocks.set(number, block);
    }
    return block;
  }
}

function pieceKey(offset: number, sizeBytes: number): string {
  return `${offset}+${sizeBytes}`;
}
