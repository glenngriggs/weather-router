/** Lines and areas for the chart as GeoJSON. */

import { contours } from 'd3-contour';
import type { Feature, FeatureCollection, LineString, MultiPolygon, Point, Polygon } from 'geojson';
import type { AreaAnswer } from '../engine/engine';
import { normalizeLonDeg, toRadians, type Position } from '../position';

const NM_PER_DEGREE = 60;
/** Room around the cells of an area for its outline. */
const MARGIN_CELLS = 2;

export type Line = Feature<LineString, { kind: string }>;

/** Over the date line the longitudes go on past 180, or the line would cross the whole map. */
export function lineOf(points: Position[], kind: string): Line {
  let lonDeg = points[0]?.lonDeg ?? 0;
  const coordinates = points.map((point) => {
    lonDeg += normalizeLonDeg(point.lonDeg - lonDeg);
    return [lonDeg, point.latDeg];
  });
  return { type: 'Feature', properties: { kind }, geometry: { type: 'LineString', coordinates } };
}

export function pointOf({ latDeg, lonDeg }: Position): Feature<Point> {
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Point', coordinates: [lonDeg, latDeg] },
  };
}

export function areaOf(corners: Position[]): Feature<Polygon> {
  const [first] = corners;
  const ring = lineOf(first ? [...corners, first] : [], '').geometry.coordinates;
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Polygon', coordinates: [ring] },
  };
}

export function collect<Shape extends Feature>(
  features: Shape[],
): FeatureCollection<Shape['geometry'], Shape['properties']> {
  return { type: 'FeatureCollection', features };
}

/** One outline around all cells of these areas. */
export function outlineOf(areas: Pick<AreaAnswer, 'cellNm' | 'cells'>[]): Feature<MultiPolygon> {
  const cells = areas.flatMap(({ cellNm, cells }) =>
    cells.map(({ latDeg, lonDeg }) => ({ latDeg, lonDeg, halfNm: cellNm / 2 })),
  );
  const [middle] = cells;
  const feature = (coordinates: number[][][][]): Feature<MultiPolygon> => ({
    type: 'Feature',
    properties: {},
    geometry: { type: 'MultiPolygon', coordinates },
  });
  if (!middle) return feature([]);

  // The rows of cells do not line up, so they are drawn on an even grid first. Its corner
  // is the corner of the first cell.
  const stepNm = Math.min(...areas.map(({ cellNm }) => cellNm));
  const [latStepDeg, lonStepDeg] = [
    stepNm / NM_PER_DEGREE,
    stepNm / NM_PER_DEGREE / Math.cos(toRadians(middle.latDeg)),
  ];
  const boxes = cells.map(({ latDeg, lonDeg, halfNm }) => {
    const row = (latDeg - middle.latDeg) / latStepDeg + 0.5;
    const column = normalizeLonDeg(lonDeg - middle.lonDeg) / lonStepDeg + 0.5;
    const half = halfNm / stepNm;
    return [row - half, row + half, column - half, column + half] as const;
  });
  const least = (side: 0 | 2) =>
    Math.floor(boxes.reduce((least, box) => Math.min(least, box[side]), 0)) - MARGIN_CELLS;
  const most = (side: 1 | 3) =>
    Math.ceil(boxes.reduce((most, box) => Math.max(most, box[side]), 0)) + MARGIN_CELLS;
  const [firstRow, firstColumn] = [least(0), least(2)];
  const [rows, columns] = [most(1) - firstRow, most(3) - firstColumn];
  const inside = new Array<number>(rows * columns).fill(0);
  for (const [south, north, west, east] of boxes) {
    for (let row = Math.round(south); row < Math.max(north, Math.round(south) + 1); row++) {
      for (let column = Math.floor(west + 0.01); column < east - 0.01; column++) {
        inside[(row - firstRow) * columns + column - firstColumn] = 1;
      }
    }
  }
  const [shape] = contours().size([columns, rows]).thresholds([0.5])(inside);
  return feature(
    (shape?.coordinates ?? []).map((polygon) =>
      polygon.map((ring) =>
        ring.map(([column = 0, row = 0]) => [
          middle.lonDeg + (column + firstColumn - 0.5) * lonStepDeg,
          middle.latDeg + (row + firstRow - 0.5) * latStepDeg,
        ]),
      ),
    ),
  );
}

/** Degrees between two lines of the grid. */
const GRID_STEPS_DEG = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20];
const MOST_GRID_LINES = 6;

/** Whole degrees of latitude and longitude, with their names. */
export function gridLines({
  southDeg,
  westDeg,
  northDeg,
  eastDeg,
}: Record<`${'south' | 'west' | 'north' | 'east'}Deg`, number>): Feature<
  LineString,
  { label: string }
>[] {
  const stepDeg =
    GRID_STEPS_DEG.find((step) => (northDeg - southDeg) / step <= MOST_GRID_LINES) ?? 20;
  const between = (from: number, to: number) => {
    const first = Math.ceil(from / stepDeg);
    const count = Math.max(0, Math.floor(to / stepDeg) - first + 1);
    return Array.from({ length: count }, (_, i) => (first + i) * stepDeg);
  };
  const line = (
    label: string,
    coordinates: number[][],
  ): Feature<LineString, { label: string }> => ({
    type: 'Feature',
    properties: { label },
    geometry: { type: 'LineString', coordinates },
  });
  return [
    ...between(southDeg, northDeg).map((lat) =>
      line(formatDegrees(lat, 'N', 'S'), [
        [westDeg, lat],
        [eastDeg, lat],
      ]),
    ),
    ...between(westDeg, eastDeg).map((lon) =>
      line(formatDegrees(normalizeLonDeg(lon), 'E', 'W'), [
        [lon, southDeg],
        [lon, northDeg],
      ]),
    ),
  ];
}

/** The name of each line where it crosses the other one through this place. */
export function gridNames(
  lines: ReturnType<typeof gridLines>,
  { latDeg, lonDeg }: Position,
): Feature<Point, { label: string; turnDeg: number }>[] {
  return lines.map(({ properties, geometry }) => {
    const [[fromLon = 0, fromLat = 0] = [], [, toLat] = []] = geometry.coordinates;
    const isLevel = fromLat === toLat;
    return {
      type: 'Feature',
      properties: { ...properties, turnDeg: isLevel ? 0 : -90 },
      geometry: { type: 'Point', coordinates: isLevel ? [lonDeg, fromLat] : [fromLon, latDeg] },
    };
  });
}

/** "42 N" or "41 30 N", in degrees and minutes. */
function formatDegrees(value: number, positive: string, negative: string): string {
  const minutes = Math.round(Math.abs(value) * 60);
  const rest = minutes % 60;
  if (minutes === 180 * 60) return '180';
  const side = value < 0 ? negative : positive;
  return `${Math.floor(minutes / 60)}${rest === 0 ? '' : ` ${String(rest).padStart(2, '0')}`} ${side}`;
}
