/** The archive of the ECMWF ensemble that dynamical.org keeps: its address, layout and tiles. */

import { Bucket, type FileVersion } from '../weather/bucket';
import type { LatLonGrid } from '../weather/windFile';
import { unpackBlosc } from './blosc';
import { IcechunkStore, type StoredArray, type StoredChunk } from './icechunkStore';
import { PACKED_VALUES, checkMetadata, readShape } from './zarrMetadata';

/** dynamical.org asks to look the address up each time. It changes with each new version. */
const STAC_RECORD =
  'https://stac.dynamical.org/ecmwf-ifs-ens-forecast-15-day-0-25-degree/collection.json';
const LONGEST_WAIT_MS = 20_000;

export type ArchiveVariable = 'wind_u_10m' | 'wind_v_10m' | 'wind_gust_10m';

const DIMENSIONS = ['init_time', 'lead_time', 'ensemble_member', 'latitude', 'longitude'];
/** Each file ends with the place and size of its tiles, and a checksum of that list. */
const INDEX_ENTRY_BYTES = 2 * BigUint64Array.BYTES_PER_ELEMENT;
const INDEX_CHECKSUM_BYTES = Uint32Array.BYTES_PER_ELEMENT;
const NOT_STORED = 2n ** 64n - 1n;
const LARGEST_ROUNDING_DEG = 1e-6;
const FULL_CIRCLE_DEG = 360;

/** One of the two directions of the grid, south or east. */
export interface TiledAxis {
  /** Grid points along one side of a tile. */
  tileCells: number;
  /** Tiles along one side of a file. */
  tilesPerFile: number;
}

/** A tile holds every hour and every member of one run. They count from the north west corner. */
export interface TilePosition {
  row: number;
  column: number;
}

/** Where to read one tile of one variable. */
export interface StoredTile {
  file: FileVersion;
  offset: number;
  sizeBytes: number;
}

export interface EnsembleArchive {
  store: IcechunkStore;
  /** Oldest first. A run is listed as soon as its first part is there. */
  runTimesUnixS: number[];
  leadTimesS: number[];
  memberCount: number;
  grid: LatLonGrid;
  rowTiles: TiledAxis;
  columnTiles: TiledAxis;
  variables: Record<ArchiveVariable, StoredArray>;
}

export async function openArchive(): Promise<EnsembleArchive> {
  const { bucket, folder } = await findAddress();
  const store = await IcechunkStore.open(bucket, folder);
  const [runTimesUnixS, leadTimesS, members, latsDeg, lonsDeg, u, v, gust] = await Promise.all([
    readCoordinate(store, 'init_time', 'int64', 'seconds since 1970-01-01'),
    readCoordinate(store, 'lead_time', 'float64', 'seconds'),
    readCoordinate(store, 'ensemble_member', 'int16', '1'),
    readCoordinate(store, 'latitude', 'float64', 'degree_north'),
    readCoordinate(store, 'longitude', 'float64', 'degree_east'),
    store.findArray('wind_u_10m'),
    store.findArray('wind_v_10m'),
    store.findArray('wind_gust_10m'),
  ]);
  if (members.some((member, i) => member !== i)) {
    throw new Error('The members of the ensemble are not in the expected order.');
  }
  const variables = { wind_u_10m: u, wind_v_10m: v, wind_gust_10m: gust };
  const shape = [runTimesUnixS, leadTimesS, members, latsDeg, lonsDeg].map((it) => it.length);
  return {
    store,
    runTimesUnixS,
    leadTimesS,
    memberCount: members.length,
    grid: gridOf(latsDeg, lonsDeg),
    ...readTiling(variables, shape),
    variables,
  };
}

async function findAddress(): Promise<{ bucket: Bucket; folder: string }> {
  const answer = await fetch(STAC_RECORD, { signal: AbortSignal.timeout(LONGEST_WAIT_MS) }).catch(
    (error: unknown) => {
      throw new Error('Could not reach dynamical.org to find the ensemble.', { cause: error });
    },
  );
  if (!answer.ok) throw new Error(`dynamical.org answered ${answer.status} for the ensemble.`);
  const record = (await answer.json()) as {
    assets?: { 'icechunk-https'?: { href?: string } };
  } | null;
  const address = record?.assets?.['icechunk-https']?.href ?? '';
  const parts = /^https:\/\/([a-z0-9-]+)\.s3\.([a-z0-9-]+)\.amazonaws\.com\/(.+?)\/?$/.exec(
    address,
  );
  if (!parts) throw new Error('dynamical.org names no address for the ensemble that works here.');
  const [, name = '', region = '', folder = ''] = parts;
  return { bucket: new Bucket(name, region), folder: `${folder}/` };
}

const COORDINATE_READERS = {
  int16: { bytes: 2, read: (view: DataView, at: number) => view.getInt16(at, true) },
  int64: { bytes: 8, read: (view: DataView, at: number) => Number(view.getBigInt64(at, true)) },
  float64: { bytes: 8, read: (view: DataView, at: number) => view.getFloat64(at, true) },
};

/** The values along one dimension, such as the hours. All of them are in one chunk. */
async function readCoordinate(
  store: IcechunkStore,
  name: string,
  type: keyof typeof COORDINATE_READERS,
  units: string,
): Promise<number[]> {
  const { metadata, findChunk } = await store.findArray(name);
  checkMetadata(name, metadata, { data_type: type, codecs: PACKED_VALUES, attributes: { units } });
  const [count = 0] = readShape(name, metadata, 'shape');
  const [chunkValues = 0] = readShape(name, metadata, 'chunk_grid.configuration.chunk_shape');
  const chunk = findChunk('0');
  if (!chunk || count > chunkValues) throw new Error(`The ensemble store has no whole ${name}.`);
  const { bytes, read } = COORDINATE_READERS[type];
  const values = await unpackBlosc(await readChunk(store, chunk), chunkValues * bytes);
  const view = new DataView(values.buffer);
  return Array.from({ length: count }, (_, i) => read(view, i * bytes));
}

async function readChunk(store: IcechunkStore, chunk: StoredChunk): Promise<Uint8Array> {
  if ('inline' in chunk) return chunk.inline;
  const file = await store.findFile(chunk.path);
  return store.readRange(file, chunk.offset, chunk.sizeBytes, new AbortController().signal);
}

function gridOf(latsDeg: number[], lonsDeg: number[]): LatLonGrid {
  const lats = evenSteps(latsDeg);
  const lons = evenSteps(lonsDeg);
  return {
    kind: 'lat_lon',
    first_lat_deg: lats.first,
    lat_step_deg: lats.step,
    first_lon_deg: lons.first,
    lon_step_deg: lons.step,
    model_rows: latsDeg.length,
    model_columns: lonsDeg.length,
    wraps: Math.abs(lons.step * lonsDeg.length - FULL_CIRCLE_DEG) < LARGEST_ROUNDING_DEG,
  };
}

function evenSteps(degrees: number[]): { first: number; step: number } {
  const [first = NaN, second = NaN] = degrees;
  const step = second - first;
  const isEven = (deg: number, i: number) =>
    Math.abs(first + i * step - deg) < LARGEST_ROUNDING_DEG;
  if (!degrees.every(isEven)) throw new Error('The grid of the ensemble is not even.');
  return { first, step };
}

/** Checks that every variable is stored in the same tiles, and returns their size. */
function readTiling(variables: Record<ArchiveVariable, StoredArray>, shape: number[]) {
  const [name, { metadata }] = ['wind_u_10m', variables.wind_u_10m] as const;
  const fileShape = readShape(name, metadata, 'chunk_grid.configuration.chunk_shape');
  const tileShape = readShape(name, metadata, 'codecs.0.configuration.chunk_shape');
  const [, hours, members] = shape;
  const [fileRows = 0, fileColumns = 0] = fileShape.slice(-2);
  const [tileRows = 0, tileColumns = 0] = tileShape.slice(-2);
  for (const [variable, array] of Object.entries(variables)) {
    checkMetadata(variable, array.metadata, {
      shape,
      dimension_names: DIMENSIONS,
      data_type: 'float32',
      attributes: { units: 'm s-1' },
      chunk_grid: {
        name: 'regular',
        configuration: { chunk_shape: [1, hours, members, fileRows, fileColumns] },
      },
      codecs: [
        {
          name: 'sharding_indexed',
          configuration: {
            chunk_shape: [1, hours, members, tileRows, tileColumns],
            codecs: PACKED_VALUES,
            index_codecs: [
              { name: 'bytes', configuration: { endian: 'little' } },
              { name: 'crc32c' },
            ],
            index_location: 'end',
          },
        },
      ],
    });
  }
  return {
    rowTiles: { tileCells: tileRows, tilesPerFile: fileRows / tileRows },
    columnTiles: { tileCells: tileColumns, tilesPerFile: fileColumns / tileColumns },
  };
}

/** Finds these tiles of one variable, or returns null if any of them is not stored yet. */
export async function findTiles(
  archive: EnsembleArchive,
  variable: ArchiveVariable,
  runNumber: number,
  tiles: TilePosition[],
): Promise<StoredTile[] | null> {
  const { rowTiles, columnTiles } = archive;
  const lists = new Map<string, Promise<TileList | null>>();
  const found = await Promise.all(
    tiles.map(async ({ row, column }) => {
      const fileRow = Math.floor(row / rowTiles.tilesPerFile);
      const fileColumn = Math.floor(column / columnTiles.tilesPerFile);
      const position = `${runNumber}/0/0/${fileRow}/${fileColumn}`;
      const reading = lists.get(position) ?? readTileList(archive, variable, position);
      lists.set(position, reading);
      const list = await reading;
      const entry =
        (row % rowTiles.tilesPerFile) * columnTiles.tilesPerFile +
        (column % columnTiles.tilesPerFile);
      return list && readEntry(list, entry);
    }),
  );
  const stored = found.filter((tile) => tile !== null);
  return stored.length === tiles.length ? stored : null;
}

interface TileList {
  file: FileVersion;
  /** The part of the file that belongs to these tiles. Today that is all of it. */
  part: { offset: number; sizeBytes: number };
  entries: DataView;
}

async function readTileList(
  { store, variables, rowTiles, columnTiles }: EnsembleArchive,
  variable: ArchiveVariable,
  position: string,
): Promise<TileList | null> {
  const part = variables[variable].findChunk(position);
  if (!part) return null;
  if ('inline' in part) throw new Error(`${variable} is no longer stored in files.`);
  const file = await store.findFile(part.path);
  const listBytes = rowTiles.tilesPerFile * columnTiles.tilesPerFile * INDEX_ENTRY_BYTES;
  const start = part.offset + part.sizeBytes - INDEX_CHECKSUM_BYTES - listBytes;
  const list = await store.readRange(file, start, listBytes, new AbortController().signal);
  return { file, part, entries: new DataView(list.buffer) };
}

function readEntry({ file, part, entries }: TileList, entry: number): StoredTile | null {
  const at = entry * INDEX_ENTRY_BYTES;
  const offset = entries.getBigUint64(at, true);
  if (offset === NOT_STORED) return null;
  const sizeBytes = Number(entries.getBigUint64(at + BigUint64Array.BYTES_PER_ELEMENT, true));
  if (Number(offset) + sizeBytes > part.sizeBytes) {
    throw new Error(`The list of tiles in ${file.path} is damaged.`);
  }
  return { file, offset: part.offset + Number(offset), sizeBytes };
}

/** All values of a tile, ordered by hour, member, row and column. A missing value is NaN. */
export async function readTile(
  { store, leadTimesS, memberCount, rowTiles, columnTiles }: EnsembleArchive,
  { file, offset, sizeBytes }: StoredTile,
  stop: AbortSignal,
): Promise<Float32Array> {
  const cells = rowTiles.tileCells * columnTiles.tileCells;
  const values = leadTimesS.length * memberCount * cells;
  const packed = await store.readRange(file, offset, sizeBytes, stop);
  // The values are little endian. So is every computer that runs a current browser.
  return new Float32Array(
    (await unpackBlosc(packed, values * Float32Array.BYTES_PER_ELEMENT)).buffer,
  );
}
