/** Works out which tiles a crop touches, and which part of each one is inside it. */

import type { Crop, LatLonGrid } from '../weather/windFile';

export interface TileArea {
  rows: TileSpan;
  columns: TileSpan;
}

/** Neighbouring rows or columns that are in the same tile. */
interface TileSpan {
  /** Tiles count from the north west corner of the grid. */
  tile: number;
  firstInTile: number;
  firstInCrop: number;
  count: number;
}

export function listTileAreas(
  grid: LatLonGrid,
  crop: Crop,
  tileRows: number,
  tileColumns: number,
): TileArea[] {
  const rows = splitIntoTiles(crop.first_row, crop.rows, tileRows, grid.model_rows);
  const columns = splitIntoTiles(crop.first_column, crop.columns, tileColumns, grid.model_columns);
  return rows.flatMap((row) => columns.map((column) => ({ rows: row, columns: column })));
}

/** A crop can run past the last column and go on at the first one. */
function splitIntoTiles(
  first: number,
  count: number,
  tileCells: number,
  gridCells: number,
): TileSpan[] {
  const spans: TileSpan[] = [];
  let firstInCrop = 0;
  while (firstInCrop < count) {
    const cell = (first + firstInCrop) % gridCells;
    const firstInTile = cell % tileCells;
    const cells = Math.min(tileCells - firstInTile, gridCells - cell, count - firstInCrop);
    spans.push({ tile: Math.floor(cell / tileCells), firstInTile, firstInCrop, count: cells });
    firstInCrop += cells;
  }
  return spans;
}
