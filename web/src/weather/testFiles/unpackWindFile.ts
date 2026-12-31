import { gunzipSync } from 'node:zlib';

export interface UnpackedWindFile {
  start: string;
  version: number | undefined;
  header: Record<string, unknown>;
  integers: number[];
}

/** Reads a wind file the way docs/WIND_FILE.md describes it, without using the packer. */
export function unpackWindFile(file: Uint8Array | null): UnpackedWindFile {
  if (file === null) throw new Error('The model has no wind here.');
  const unpacked = gunzipSync(file.subarray(5));
  const headerEnd = 4 + unpacked.readUInt32LE(0);
  const integers: number[] = [];
  for (let at = headerEnd; at < unpacked.length; at += 2) integers.push(unpacked.readInt16LE(at));
  return {
    start: new TextDecoder().decode(file.subarray(0, 4)),
    version: file[4],
    header: JSON.parse(unpacked.toString('utf8', 4, headerEnd)) as Record<string, unknown>,
    integers,
  };
}
