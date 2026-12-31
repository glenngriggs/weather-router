/** NOAA's coastal and Great Lakes models (OFS), and which of them fit an area. */

import { cropLatLon, type LatLonBox } from '../weather/cropping';
import type { LatLonGrid } from '../weather/windFile';
import modelsJson from './coastalModels.json';

/** One entry of coastalModels.json, which make_coastal_models.py writes. */
export interface CoastalModel {
  name: string;
  /** Folder in the bucket and start of each file name. */
  folder: string;
  isLake: boolean;
  runHoursUtc: number[];
  /** Forecast hours of a run. Each one is a file. */
  firstHour: number;
  lastHour: number;
  everyHours: number;
  /** All files of a model are equally long. Another length means another layout. */
  fileBytes: number;
  timeOffset: number;
  timeZeroUnixS: number;
  grid: LatLonGrid;
  chunkColumns: number;
  /** Pieces of the grid that are stored in one go, row after row. Those without water are left out. */
  chunks: Chunk[];
}

export interface Chunk {
  firstRow: number;
  firstColumn: number;
  firstWaterRow: number;
  lastWaterRow: number;
  /** Where the first row of the surface starts in the file. */
  uOffset: number;
  vOffset: number;
}

/** Finest grid first, because the engine takes the first file with a value. */
const MODELS = modelsJson as CoastalModel[];

/** A boat stays on its lake, so another lake at the edge of the area would be a wasted download. */
export function coastalModelsFor(area: LatLonBox): CoastalModel[] {
  return MODELS.filter((model) =>
    model.isLake ? holdsMiddle(model, area) : cropLatLon(model.grid, area, 0) !== null,
  );
}

export function isOnGreatLakes(area: LatLonBox): boolean {
  return MODELS.some((model) => model.isLake && holdsMiddle(model, area));
}

function holdsMiddle({ grid }: CoastalModel, { southDeg, westDeg, northDeg, eastDeg }: LatLonBox) {
  const row = ((southDeg + northDeg) / 2 - grid.first_lat_deg) / grid.lat_step_deg;
  // Across the date line this is a point in Europe or Africa, which is not on a lake either.
  const column = ((westDeg + eastDeg) / 2 - grid.first_lon_deg) / grid.lon_step_deg;
  return row >= 0 && row < grid.model_rows && column >= 0 && column < grid.model_columns;
}
