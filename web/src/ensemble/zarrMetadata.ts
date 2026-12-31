/** Checks the descriptions of the arrays (zarr.json), so that a new layout is never misread. */

/** The packing the archive uses everywhere: shuffled bytes, then Zstandard. */
export const PACKED_VALUES = [
  { name: 'bytes', configuration: { endian: 'little' } },
  { name: 'blosc', configuration: { cname: 'zstd', shuffle: 'shuffle' } },
];

/** Throws if anything in `expected` is not the same in the metadata. More may be in there. */
export function checkMetadata(name: string, metadata: unknown, expected: unknown): void {
  if (!holds(metadata, expected)) {
    throw new Error(`${name} in the ensemble store has a new form that this site cannot read yet.`);
  }
}

function holds(actual: unknown, expected: unknown): boolean {
  if (typeof expected !== 'object' || expected === null) return actual === expected;
  return Object.entries(expected).every(([key, value]) => holds(valueAt(actual, key), value));
}

function valueAt(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

/** A list of whole numbers above 0, such as a shape. `path` leads to it, with dots in between. */
export function readShape(name: string, metadata: unknown, path: string): number[] {
  const shape = path.split('.').reduce(valueAt, metadata);
  if (Array.isArray(shape) && shape.every((size) => Number.isInteger(size) && size > 0)) {
    return shape as number[];
  }
  throw new Error(`${name} in the ensemble store does not say how large it is.`);
}
