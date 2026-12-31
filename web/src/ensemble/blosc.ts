/** Unpacks the two kinds of compressed data in the ensemble store: plain Zstandard and Blosc. */

import { ZSTDDecoder } from 'zstddec';

// The layout of a Blosc 1 chunk, all little endian.
// Source: https://github.com/Blosc/c-blosc/blob/main/README_CHUNK_FORMAT.rst
const VERSION = 2;
const FLAGS_AT = 2;
const BYTES_PER_VALUE_AT = 3;
const UNPACKED_BYTES_AT = 4;
const BLOCK_BYTES_AT = 8;
const PACKED_BYTES_AT = 12;
const HEADER_BYTES = 16;
const IS_STORED_AS_IS = 0x02;
/** Shuffled bytes, blocks that are not split any further, and Zstandard. */
const EXPECTED_FLAGS = 0x91;

const decoder = new ZSTDDecoder();

export async function unpackZstandard(packed: Uint8Array): Promise<Uint8Array> {
  await decoder.init();
  const unpacked = decoder.decode(packed);
  if (unpacked.length === 0) throw new Error('A compressed part of the ensemble is damaged.');
  return unpacked;
}

export async function unpackBlosc(
  packed: Uint8Array,
  expectedBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  await decoder.init();
  const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
  const flags = view.getUint8(FLAGS_AT);
  const unpackedBytes = view.getUint32(UNPACKED_BYTES_AT, true);
  if (
    view.getUint8(0) !== VERSION ||
    unpackedBytes !== expectedBytes ||
    view.getUint32(PACKED_BYTES_AT, true) !== packed.length
  ) {
    throw new Error('A part of the ensemble is damaged or has a new form.');
  }
  if (flags & IS_STORED_AS_IS) return packed.slice(HEADER_BYTES, HEADER_BYTES + unpackedBytes);
  if (flags !== EXPECTED_FLAGS) {
    throw new Error('The ensemble is compressed in a way this site cannot read yet.');
  }

  const unpacked = new Uint8Array(unpackedBytes);
  const blockBytes = view.getUint32(BLOCK_BYTES_AT, true);
  const bytesPerValue = view.getUint8(BYTES_PER_VALUE_AT);
  for (let block = 0; block * blockBytes < unpackedBytes; block++) {
    const target = unpacked.subarray(block * blockBytes, (block + 1) * blockBytes);
    const start = view.getUint32(HEADER_BYTES + block * Uint32Array.BYTES_PER_ELEMENT, true);
    unshuffle(unpackBlock(packed, view, start, target.length), bytesPerValue, target);
  }
  return unpacked;
}

function unpackBlock(
  packed: Uint8Array,
  view: DataView,
  start: number,
  unpackedBytes: number,
): Uint8Array {
  const first = start + Uint32Array.BYTES_PER_ELEMENT;
  const block = packed.subarray(first, first + view.getUint32(start, true));
  // A block that would not get smaller is kept as it was.
  const unpacked = block.length === unpackedBytes ? block : decoder.decode(block, unpackedBytes);
  if (unpacked.length !== unpackedBytes) {
    throw new Error('A part of the ensemble is damaged.');
  }
  return unpacked;
}

/** Shuffled data has the first byte of every value, then the second byte of every value. */
function unshuffle(shuffled: Uint8Array, bytesPerValue: number, target: Uint8Array): void {
  const values = Math.floor(shuffled.length / bytesPerValue);
  for (let byte = 0; byte < bytesPerValue; byte++) {
    for (let value = 0; value < values; value++) {
      target[value * bytesPerValue + byte] = shuffled[byte * values + value] ?? 0;
    }
  }
}
