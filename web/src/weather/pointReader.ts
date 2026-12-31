/** Reads single grid points out of the Open-Meteo bucket, with all their hours. */

import { OmDataType, OmFileReader } from '@openmeteo/file-reader';
import type { Position } from '../position';
import type { FileVersion } from './bucket';
import { nearestPoint } from './cropping';
import type { OpenMeteoModel } from './openMeteoModels';
import { checkShape, checkUnit, readStoredTimes, settle, type StoredUnit } from './openMeteoReader';
import { RemoteOmFile } from './remoteOmFile';

/**
 * The index of a large file has a different part for each place, so small blocks save bytes.
 * At 12 stations and 3 models they took 0.3 MB, against 1 MB with the blocks for whole areas.
 */
const BLOCK_BYTES = 8192;

export interface PointValues {
  timesUnixS: number[];
  /** One list for each place, with a value for each time. Null outside the model. */
  places: (Float32Array | null)[];
}

/** The values of one variable at the grid point nearest to each place. */
export async function readAtPlaces(
  model: Pick<OpenMeteoModel, 'name' | 'grid'>,
  version: FileVersion,
  variable: string,
  unit: StoredUnit,
  places: Position[],
): Promise<PointValues> {
  const stop = new AbortController();
  const file = new RemoteOmFile(version, stop.signal, BLOCK_BYTES);
  const reader = await OmFileReader.create(file);
  try {
    await checkUnit(reader, variable, unit);
    const timesUnixS = await readStoredTimes(reader, variable);
    checkShape(model, variable, reader, timesUnixS.length);
    const reads = places.map((place) => {
      const point = nearestPoint(model.grid, place);
      return point && readPoint(reader, point.row, point.column, timesUnixS.length);
    });
    return { timesUnixS, places: await settle(reads, stop) };
  } finally {
    reader.dispose();
    await file.close();
  }
}

/** The hours of a point are stored side by side, so all of them cost no more than one. */
function readPoint(
  reader: OmFileReader,
  row: number,
  column: number,
  times: number,
): Promise<Float32Array> {
  return reader.read({
    type: OmDataType.FloatArray,
    ranges: [
      { start: row, end: row + 1 },
      { start: column, end: column + 1 },
      { start: 0, end: times },
    ],
  });
}
