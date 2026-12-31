/** Downloads the tiles of one run and turns them into a wind file for each member. */

import { settle } from '../weather/openMeteoReader';
import {
  MISSING,
  fileVariable,
  packWindFile,
  toFileInteger,
  type Crop,
  type VariableName,
  type WindDescription,
} from '../weather/windFile';
import { readTile, type EnsembleArchive, type StoredTile } from './ensembleArchive';
import type { TileArea } from './tileAreas';

/** Starts again from 0 if an older run has to be used after all. */
export interface DownloadProgress {
  doneBytes: number;
  totalBytes: number;
}

/** One tile of one variable to download, and where its values belong. */
export interface TileToRead {
  variable: VariableName;
  area: TileArea;
  stored: StoredTile;
}

/** An hour of the forecast that is wanted. */
export interface LeadTime {
  /** Position in the archive. */
  number: number;
  hour: number;
}

/** The part of a file that is the same for all members. */
export type MemberDescription = Omit<WindDescription, 'variables'>;

type Integers = Int16Array<ArrayBuffer>;

/** A run that is listed but has no wind at some hour or place. That must never look like calm. */
export class IncompleteRunError extends Error {}

/** Each is about 5 MB. They are unpacked one after the other, to 18 MB. */
const TILES_AT_ONCE = 6;

/** One file for each member, in the order of the archive. */
export async function readMemberFiles(
  archive: EnsembleArchive,
  tiles: TileToRead[],
  leadTimes: LeadTime[],
  crop: Crop,
  description: MemberDescription,
  onProgress: (progress: DownloadProgress) => void,
): Promise<Uint8Array<ArrayBuffer>[]> {
  const names = [...new Set(tiles.map(({ variable }) => variable))];
  const values = leadTimes.length * crop.rows * crop.columns;
  const members = Array.from(
    { length: archive.memberCount },
    () => new Map(names.map((name) => [name, new Int16Array(values).fill(MISSING)])),
  );

  const totalBytes = tiles.reduce((sum, { stored }) => sum + stored.sizeBytes, 0);
  let doneBytes = 0;
  onProgress({ doneBytes, totalBytes });
  const stop = new AbortController();
  const waiting = tiles.values();
  const readTiles = async () => {
    for (const { variable, area, stored } of waiting) {
      const tile = await readTile(archive, stored, stop.signal);
      members.forEach((integers, member) => {
        const target = integers.get(variable);
        if (target) copyTile(archive, tile, { variable, area, member }, leadTimes, crop, target);
      });
      doneBytes += stored.sizeBytes;
      onProgress({ doneBytes, totalBytes });
    }
  };
  await settle(Array.from({ length: TILES_AT_ONCE }, readTiles), stop);
  return packMembers(members, description);
}

function copyTile(
  { memberCount, rowTiles, columnTiles }: EnsembleArchive,
  tile: Float32Array,
  { variable, area, member }: { variable: VariableName; area: TileArea; member: number },
  leadTimes: LeadTime[],
  crop: Crop,
  target: Integers,
): void {
  const { rows, columns } = area;
  leadTimes.forEach(({ number, hour }, step) => {
    // A gust is the peak since the step before, so there is none at the start of the run.
    const mayBeMissing = variable === 'gust' && hour === 0;
    for (let row = 0; row < rows.count; row++) {
      const tileRow = (number * memberCount + member) * rowTiles.tileCells + rows.firstInTile + row;
      const from = tileRow * columnTiles.tileCells + columns.firstInTile;
      const cropRow = step * crop.rows + rows.firstInCrop + row;
      const to = cropRow * crop.columns + columns.firstInCrop;
      for (let column = 0; column < columns.count; column++) {
        const value = tile[from + column] ?? NaN;
        if (Number.isNaN(value) && !mayBeMissing) {
          throw new IncompleteRunError(`Member ${member} has no ${variable} at hour ${hour}.`);
        }
        target[to + column] = toFileInteger(value);
      }
    }
  });
}

/** Lets go of each member as soon as it is packed, because an ocean takes hundreds of MB. */
async function packMembers(
  members: Map<VariableName, Integers>[],
  description: MemberDescription,
): Promise<Uint8Array<ArrayBuffer>[]> {
  const files: Uint8Array<ArrayBuffer>[] = [];
  for (let member = members.shift(); member; member = members.shift()) {
    const variables = [...member].map(([name, integers]) => fileVariable(name, 'm/s', integers));
    const file = await packWindFile({ ...description, variables });
    if (file === null) throw new Error(`Member ${files.length} of the ensemble has no wind.`);
    files.push(file);
  }
  return files;
}
