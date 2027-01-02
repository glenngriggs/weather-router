import type {
  Crop,
  CroppedGrid,
  Grid,
  LambertGrid,
  LatLonGrid,
  RectangularGrid,
  ReducedGaussianGrid,
  RotatedLatLonGrid,
  RowCrop,
  WindAxes,
} from './windFile';
import { normalizeLonDeg, toRadians, type Position } from '../position';
import type { OpenMeteoModel } from './openMeteoModels';

/** A box that crosses the date line has a west edge larger than its east edge. */
export interface LatLonBox {
  southDeg: number;
  westDeg: number;
  northDeg: number;
  eastDeg: number;
}

/** Neighbouring points in one row of the stored array, and where they go in the cropped grid. */
export interface ArrayPiece {
  row: number;
  firstColumn: number;
  columns: number;
  /** Position in the crop of the first point of the piece. */
  firstCell: number;
}

type CroppedModel = Pick<OpenMeteoModel, 'name' | 'grid' | 'marginCells'>;

/** Whole grid lines from `first`, `count` of them. */
interface Span {
  first: number;
  count: number;
}

type LatLonPoint = [latDeg: number, lonDeg: number];

export interface GridPosition {
  row: number;
  column: number;
}

/** The engine needs two rows and two columns to find a value between them. */
const FEWEST_GRID_LINES = 2;
const FULL_CIRCLE_DEG = 360;
const METERS_PER_NM = 1852;
const NM_PER_DEGREE = 60;
/**
 * On a bent grid the edge of the box is a curve. With this many points along each side,
 * the curve strays less than one cell between two of them, even for an ocean.
 */
const POINTS_PER_SIDE = 100;
/**
 * Up to this width no part of a box is more than half a circle from its middle, so its edge
 * can be followed on a bent grid. Tried on random boxes, it only went wrong above 200 degrees.
 */
const WIDEST_ON_BENT_GRID_DEG = 180;
/** The cone map has no place for the south pole. Nothing we read is anywhere near it. */
const SOUTHERNMOST_ON_CONE_DEG = -89;

/** Whether the model has at least part of this area, in a shape that can be cut out. */
export function canCropGrid({ grid, marginCells }: CroppedModel, box: LatLonBox): boolean {
  return canFollowEdge(grid, box) && cropAnyGrid(grid, box, marginCells) !== null;
}

/** Whether no part of the box is past the edge of the model. */
export function holdsBox({ grid, marginCells }: CroppedModel, box: LatLonBox): boolean {
  if (grid.kind === 'reduced_gaussian' || (grid.kind === 'lat_lon' && grid.wraps)) return true;
  const crop = canFollowEdge(grid, box) ? cropRectangle(grid, box, marginCells) : null;
  return (
    crop !== null &&
    crop.first_row > 0 &&
    crop.first_column > 0 &&
    crop.first_row + crop.rows < grid.model_rows &&
    crop.first_column + crop.columns < grid.model_columns
  );
}

export function cropGrid({ name, grid, marginCells }: CroppedModel, box: LatLonBox): CroppedGrid {
  checkBox(box);
  if (!canFollowEdge(grid, box)) {
    throw new Error(
      `The ${name} grid cannot be cut to this area. Choose a smaller area or another model.`,
    );
  }
  const cropped = cropAnyGrid(grid, box, marginCells);
  if (cropped === null) throw new Error(`This area is outside the ${name} model.`);
  return cropped;
}

/**
 * A bent grid is cut to the rows and columns that the edge of the box passes through. That
 * holds the whole box, unless the box is very wide or has a pole of the turned grid inside.
 */
function canFollowEdge(grid: Grid, box: LatLonBox): boolean {
  if (grid.kind === 'lat_lon' || grid.kind === 'reduced_gaussian') return true;
  if (boxWidthDeg(box) > WIDEST_ON_BENT_GRID_DEG) return false;
  if (grid.kind === 'lambert') return true;
  const { south_pole_lat_deg, south_pole_lon_deg } = grid;
  return (
    !holds(box, south_pole_lat_deg, south_pole_lon_deg) &&
    !holds(box, -south_pole_lat_deg, south_pole_lon_deg + FULL_CIRCLE_DEG / 2)
  );
}

function holds(box: LatLonBox, latDeg: number, lonDeg: number): boolean {
  return (
    latDeg >= box.southDeg &&
    latDeg <= box.northDeg &&
    degreesEastOf(box.westDeg, lonDeg) <= boxWidthDeg(box)
  );
}

function cropAnyGrid(grid: Grid, box: LatLonBox, marginCells: number): CroppedGrid | null {
  if (grid.kind === 'reduced_gaussian') return cropReducedGaussian(grid, box, marginCells);
  const crop = cropRectangle(grid, box, marginCells);
  return crop && { ...grid, crop };
}

function cropRectangle(grid: RectangularGrid, box: LatLonBox, marginCells: number): Crop | null {
  switch (grid.kind) {
    case 'lat_lon':
      return cropLatLon(grid, box, marginCells);
    case 'rotated_lat_lon':
      return cropBentGrid(grid, box, marginCells, rotatedPosition(grid, middleOf(box)));
    case 'lambert':
      return cropBentGrid(grid, box, marginCells, lambertPosition(grid, middleOf(box)));
  }
}

/** Where the stored array has the grid point nearest to a place. Null outside the grid. */
export function nearestPoint(grid: Grid, { latDeg, lonDeg }: Position): GridPosition | null {
  if (grid.kind === 'reduced_gaussian') {
    const row = Math.min(2 * grid.n - 1, Math.max(0, Math.round(gaussianRow(grid, latDeg))));
    const points = pointsInRow(grid, row);
    const point = Math.round((degreesEastOf(0, lonDeg) * points) / FULL_CIRCLE_DEG) % points;
    return { row: 0, column: firstPointOfRow(grid, row) + point };
  }
  const position = placeOnGrid(grid, { latDeg, lonDeg });
  const [row, column] = [Math.round(position.row), Math.round(position.column)];
  const isInside = row >= 0 && row < grid.model_rows && column >= 0 && column < grid.model_columns;
  return isInside ? { row, column } : null;
}

/** Where a point of a cone map lies on the earth. The other way around is `lambertPosition`. */
export function placeOfNode(grid: LambertGrid, row: number, column: number): Position {
  const tangentRad = toRadians(grid.tangent_lat_deg);
  const cone = Math.sin(tangentRad);
  const quarterCircle = Math.PI / 4;
  const scale =
    ((grid.earth_radius_m * Math.cos(tangentRad)) / cone) *
    Math.tan(quarterCircle + tangentRad / 2) ** cone;
  const first = {
    distanceM: scale / Math.tan(quarterCircle + toRadians(grid.first_lat_deg) / 2) ** cone,
    turnRad: cone * toRadians(signedDegrees(grid.first_lon_deg - grid.central_lon_deg)),
  };
  const eastM = first.distanceM * Math.sin(first.turnRad) + column * grid.step_m;
  const northM = -first.distanceM * Math.cos(first.turnRad) + row * grid.step_m;
  const onCone = (scale / Math.hypot(eastM, northM)) ** (1 / cone);
  return {
    latDeg: toDegrees(2 * (Math.atan(onCone) - quarterCircle)),
    lonDeg: normalizeLonDeg(grid.central_lon_deg + toDegrees(Math.atan2(eastM, -northM)) / cone),
  };
}

/** How far a place is inside the edge of the whole model. Below zero it is outside. */
export function insideEdgeNm(grid: Grid, place: Position): number {
  if (grid.kind === 'reduced_gaussian' || (grid.kind === 'lat_lon' && grid.wraps)) return Infinity;
  const { row, column } = placeOnGrid(grid, place);
  const [rowNm, columnNm] = spacingNm(grid, row);
  return Math.min(
    Math.min(row, grid.model_rows - 1 - row) * rowNm,
    Math.min(column, grid.model_columns - 1 - column) * columnNm,
  );
}

/** Between two rows, and between two columns at this row. */
function spacingNm(grid: RectangularGrid, row: number): [number, number] {
  if (grid.kind === 'lambert') return [grid.step_m / METERS_PER_NM, grid.step_m / METERS_PER_NM];
  const narrowing = Math.cos(toRadians(grid.first_lat_deg + row * grid.lat_step_deg));
  return [
    Math.abs(grid.lat_step_deg) * NM_PER_DEGREE,
    Math.abs(grid.lon_step_deg) * NM_PER_DEGREE * narrowing,
  ];
}

/** How far the north of the wind arrows is turned clockwise from true north at this place. */
export function gridTurnDeg(grid: Grid, windAxes: WindAxes, { lonDeg }: Position): number {
  if (windAxes === 'true_north' || grid.kind !== 'lambert') return 0;
  return Math.sin(toRadians(grid.tangent_lat_deg)) * normalizeLonDeg(lonDeg - grid.central_lon_deg);
}

/** The row and column of the whole model at a place. Neither has to be whole. */
export function placeOnGrid(grid: RectangularGrid, { latDeg, lonDeg }: Position): GridPosition {
  switch (grid.kind) {
    case 'lat_lon':
      return {
        row: (latDeg - grid.first_lat_deg) / grid.lat_step_deg,
        column: degreesEastOf(grid.first_lon_deg, lonDeg) / grid.lon_step_deg,
      };
    case 'rotated_lat_lon':
      return rotatedPosition(grid, [latDeg, lonDeg])(latDeg, lonDeg);
    case 'lambert':
      return lambertPosition(grid, [latDeg, lonDeg])(latDeg, lonDeg);
  }
}

/** Shape of the stored array, as rows and columns. The reduced Gaussian grid is one long row. */
export function storedShape(grid: Grid): [number, number] {
  return grid.kind === 'reduced_gaussian'
    ? [1, firstPointOfRow(grid, 2 * grid.n)]
    : [grid.model_rows, grid.model_columns];
}

export function listArrayPieces(grid: CroppedGrid): ArrayPiece[] {
  let cellsBefore = 0;
  return listRows(grid).flatMap(({ row, rowStart, rowLength, first, count }) => {
    const firstCell = cellsBefore;
    cellsBefore += count;
    return splitAtLastColumn(first, count, rowLength).map((part) => ({
      row,
      firstColumn: rowStart + part.first,
      columns: part.count,
      firstCell: firstCell + part.offset,
    }));
  });
}

/** The cropped rows, with the place of each whole row in the stored array. */
function listRows(grid: CroppedGrid) {
  if (grid.kind === 'reduced_gaussian') {
    return grid.row_crops.map(({ first_point, points }, i) => ({
      row: 0,
      rowStart: firstPointOfRow(grid, grid.first_row + i),
      rowLength: pointsInRow(grid, grid.first_row + i),
      first: first_point,
      count: points,
    }));
  }
  const { first_row, first_column, rows, columns } = grid.crop;
  return Array.from({ length: rows }, (_, i) => ({
    row: first_row + i,
    rowStart: 0,
    rowLength: grid.model_columns,
    first: first_column,
    count: columns,
  }));
}

function checkBox({ southDeg, westDeg, northDeg, eastDeg }: LatLonBox): void {
  const latitudesFit = southDeg >= -90 && southDeg < northDeg && northDeg <= 90;
  const longitudesFit = [westDeg, eastDeg].every((lon) => Math.abs(lon) <= FULL_CIRCLE_DEG);
  if (!latitudesFit || !longitudesFit || westDeg === eastDeg) {
    throw new Error(
      `This is not a valid area: south ${southDeg}, west ${westDeg}, north ${northDeg}, east ${eastDeg}.`,
    );
  }
}

export function degreesEastOf(startDeg: number, lonDeg: number): number {
  return (((lonDeg - startDeg) % FULL_CIRCLE_DEG) + FULL_CIRCLE_DEG) % FULL_CIRCLE_DEG;
}

/** The same direction as an angle from -180 up to 180. */
function signedDegrees(angleDeg: number): number {
  return degreesEastOf(-FULL_CIRCLE_DEG / 2, angleDeg) - FULL_CIRCLE_DEG / 2;
}

/** A box from -180 to 180 is the whole circle, not an empty one. */
function boxWidthDeg({ westDeg, eastDeg }: LatLonBox): number {
  return degreesEastOf(westDeg, eastDeg) || FULL_CIRCLE_DEG;
}

/** The grid lines around all these positions, with the margin. */
function spanAround(positions: number[], marginCells: number): Span {
  const first = Math.floor(Math.min(...positions)) - marginCells;
  const last = Math.ceil(Math.max(...positions)) + marginCells;
  return { first, count: last - first + 1 };
}

/** The part of a span that a grid of this size has, or null if that is too little to use. */
function limitTo(size: number, span: Span): Span | null {
  const first = Math.max(span.first, 0);
  const count = Math.min(span.first + span.count, size) - first;
  return count >= FEWEST_GRID_LINES ? { first, count } : null;
}

/** Columns of a row that goes all the way around the earth. */
function cropCircle(
  columns: number,
  firstLonDeg: number,
  box: LatLonBox,
  marginCells: number,
): Span {
  const columnsPerDegree = columns / FULL_CIRCLE_DEG;
  const westColumn = degreesEastOf(firstLonDeg, box.westDeg) * columnsPerDegree;
  const eastColumn = westColumn + boxWidthDeg(box) * columnsPerDegree;
  const span = spanAround([westColumn, eastColumn], marginCells);
  if (span.count >= columns) return { first: 0, count: columns };
  return { first: (span.first + columns) % columns, count: span.count };
}

export function cropLatLon(grid: LatLonGrid, box: LatLonBox, marginCells: number): Crop | null {
  const rowOf = (latDeg: number) => (latDeg - grid.first_lat_deg) / grid.lat_step_deg;
  const rows = spanAround([rowOf(box.southDeg), rowOf(box.northDeg)], marginCells);
  const columns = grid.wraps
    ? cropCircle(grid.model_columns, grid.first_lon_deg, box, marginCells)
    : limitTo(grid.model_columns, columnsBeside(grid, box, marginCells));
  return joinSpans(limitTo(grid.model_rows, rows), columns);
}

/** Columns of a regional grid. The box may start on either side of its first column. */
function columnsBeside(grid: LatLonGrid, box: LatLonBox, marginCells: number): Span {
  const westColumn = signedDegrees(box.westDeg - grid.first_lon_deg) / grid.lon_step_deg;
  const eastColumn = westColumn + boxWidthDeg(box) / grid.lon_step_deg;
  return spanAround([westColumn, eastColumn], marginCells);
}

function cropBentGrid(
  grid: RectangularGrid,
  box: LatLonBox,
  marginCells: number,
  positionOf: (latDeg: number, lonDeg: number) => GridPosition,
): Crop | null {
  const edge = pointsAlongEdge(box).map(([latDeg, lonDeg]) => positionOf(latDeg, lonDeg));
  const rows = spanAround(
    edge.map(({ row }) => row),
    marginCells,
  );
  const columns = spanAround(
    edge.map(({ column }) => column),
    marginCells,
  );
  return joinSpans(limitTo(grid.model_rows, rows), limitTo(grid.model_columns, columns));
}

function joinSpans(rows: Span | null, columns: Span | null): Crop | null {
  if (rows === null || columns === null) return null;
  return {
    first_row: rows.first,
    first_column: columns.first,
    rows: rows.count,
    columns: columns.count,
  };
}

function middleOf(box: LatLonBox): LatLonPoint {
  return [(box.southDeg + box.northDeg) / 2, box.westDeg + boxWidthDeg(box) / 2];
}

function pointsAlongEdge(box: LatLonBox): LatLonPoint[] {
  const height = box.northDeg - box.southDeg;
  const width = boxWidthDeg(box);
  return Array.from({ length: POINTS_PER_SIDE + 1 }, (_, i) => i / POINTS_PER_SIDE).flatMap(
    (part): LatLonPoint[] => [
      [box.southDeg, box.westDeg + part * width],
      [box.northDeg, box.westDeg + part * width],
      [box.southDeg + part * height, box.westDeg],
      [box.southDeg + part * height, box.westDeg + width],
    ],
  );
}

const toDegrees = (rad: number) => (rad * 180) / Math.PI;

/**
 * Longitudes jump by a full circle somewhere. Both maps below measure them from the middle of
 * the box, which puts the jump half a circle away, so the edge of the box stays in one piece.
 */
function lambertPosition(grid: LambertGrid, [, middleLonDeg]: LatLonPoint) {
  const tangentRad = toRadians(grid.tangent_lat_deg);
  const cone = Math.sin(tangentRad);
  const middleTurnDeg = signedDegrees(middleLonDeg - grid.central_lon_deg);
  const mapCoordinates = (latDeg: number, turnDeg: number) => {
    const onConeRad = toRadians(Math.max(latDeg, SOUTHERNMOST_ON_CONE_DEG));
    const quarterCircle = Math.PI / 4;
    const distanceFromPoleM =
      ((grid.earth_radius_m * Math.cos(tangentRad)) / cone) *
      (Math.tan(quarterCircle + tangentRad / 2) / Math.tan(quarterCircle + onConeRad / 2)) ** cone;
    const turnRad = cone * toRadians(turnDeg);
    return {
      eastM: distanceFromPoleM * Math.sin(turnRad),
      northM: -distanceFromPoleM * Math.cos(turnRad),
    };
  };
  const first = mapCoordinates(grid.first_lat_deg, grid.first_lon_deg - grid.central_lon_deg);
  return (latDeg: number, lonDeg: number): GridPosition => {
    const turnDeg = middleTurnDeg + signedDegrees(lonDeg - middleLonDeg);
    const { eastM, northM } = mapCoordinates(latDeg, turnDeg);
    return {
      row: (northM - first.northM) / grid.step_m,
      column: (eastM - first.eastM) / grid.step_m,
    };
  };
}

function rotatedPosition(grid: RotatedLatLonGrid, middle: LatLonPoint) {
  // The south pole of the grid is moved, so its equator crosses the meridian of that pole
  // at 90 degrees north of it.
  const tiltRad = toRadians(90 + grid.south_pole_lat_deg);
  const rotate = (latDeg: number, lonDeg: number) => {
    const lat = toRadians(latDeg);
    const lon = toRadians(lonDeg - grid.south_pole_lon_deg);
    const x = Math.cos(lat) * Math.cos(lon);
    const y = Math.cos(lat) * Math.sin(lon);
    const z = Math.sin(lat);
    const rotatedLatSine = z * Math.cos(tiltRad) - x * Math.sin(tiltRad);
    return {
      latDeg: toDegrees(Math.asin(Math.min(1, Math.max(-1, rotatedLatSine)))),
      lonDeg: toDegrees(Math.atan2(y, x * Math.cos(tiltRad) + z * Math.sin(tiltRad))),
    };
  };
  const middleLonDeg = rotate(...middle).lonDeg;
  return (latDeg: number, lonDeg: number): GridPosition => {
    const rotated = rotate(latDeg, lonDeg);
    const rotatedLonDeg = middleLonDeg + signedDegrees(rotated.lonDeg - middleLonDeg);
    return {
      row: (rotated.latDeg - grid.first_lat_deg) / grid.lat_step_deg,
      column: (rotatedLonDeg - grid.first_lon_deg) / grid.lon_step_deg,
    };
  };
}

export function pointsInRow({ n }: ReducedGaussianGrid, row: number): number {
  const rowsFromPole = Math.min(row, 2 * n - 1 - row);
  return 20 + 4 * rowsFromPole;
}

/** Points in all rows north of this one. */
function firstPointOfRow({ n }: ReducedGaussianGrid, row: number): number {
  const pointsNorthOf = (northernRow: number) => 2 * northernRow * northernRow + 18 * northernRow;
  return row <= n ? pointsNorthOf(row) : 2 * pointsNorthOf(n) - pointsNorthOf(2 * n - row);
}

/** Rows run from north to south. The result is within 0.02 rows of the true one. */
export function gaussianRow({ n }: ReducedGaussianGrid, latDeg: number): number {
  const rowStepDeg = 180 / (2 * n + 0.5);
  return n - 0.5 - latDeg / rowStepDeg;
}

function cropReducedGaussian(
  grid: ReducedGaussianGrid,
  box: LatLonBox,
  marginCells: number,
): CroppedGrid | null {
  const span = spanAround(
    [gaussianRow(grid, box.northDeg), gaussianRow(grid, box.southDeg)],
    marginCells,
  );
  const rows = limitTo(2 * grid.n, span);
  if (rows === null) return null;
  const rowCrops = Array.from({ length: rows.count }, (_, i): RowCrop => {
    const crop = cropCircle(pointsInRow(grid, rows.first + i), 0, box, marginCells);
    return { first_point: crop.first, points: crop.count };
  });
  return { ...grid, first_row: rows.first, row_crops: rowCrops };
}

/** A crop can run past the last column and go on at the first one. */
function splitAtLastColumn(first: number, count: number, columns: number) {
  const beforeEnd = Math.min(count, columns - first);
  const parts = [{ first, count: beforeEnd, offset: 0 }];
  if (beforeEnd < count) parts.push({ first: 0, count: count - beforeEnd, offset: beforeEnd });
  return parts;
}
