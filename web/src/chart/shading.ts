/** Wind speed as flat colors in fixed steps, like the depth steps of a chart. */

import { contours } from 'd3-contour';
import type { Feature, FeatureCollection, MultiLineString, MultiPolygon } from 'geojson';
import { windAt, positionIn, type WindGrid } from './windGrid';

/** Below the first step the water keeps its own color. */
export const WIND_STEPS_KN = [10, 15, 20, 25, 30];

type Step = Feature<MultiPolygon | MultiLineString, { knots: number }>;

/**
 * For each step a shape, inside the one before, and a line along its edge. There is no line where
 * only the forecast ends and not the wind.
 */
export function shadeWind(grid: WindGrid, unixS: number): FeatureCollection<Step['geometry']> {
  const { rows, columns } = grid;
  const speeds = Array.from({ length: rows * columns }, (_, i) => {
    const place = positionIn(grid, Math.floor(i / columns), i % columns);
    return windAt(grid, place, unixS)?.speedKn ?? NaN;
  });
  const shapes = contours().size([columns, rows]).thresholds(WIND_STEPS_KN)(speeds);
  const isKnown = (column: number, row: number) =>
    column >= 0 && column < columns && Number.isFinite(speeds[row * columns + column]);
  const isInside = ([column = 0, row = 0]: number[]) =>
    around(column).every((x) => around(row).every((y) => isKnown(x, y)));
  const features = shapes.flatMap(({ value, coordinates }): Step[] => {
    const properties = { knots: value };
    const toChart = (ring: number[][]) => ring.map((point) => onChart(grid, point));
    const area = coordinates.map((polygon) => polygon.map(toChart));
    const edges = coordinates.flat().flatMap((ring) => splitWhere(ring, isInside).map(toChart));
    return [
      { type: 'Feature', properties, geometry: { type: 'MultiPolygon', coordinates: area } },
      { type: 'Feature', properties, geometry: { type: 'MultiLineString', coordinates: edges } },
    ];
  });
  return { type: 'FeatureCollection', features };
}

/** The grid lines on both sides of a place. The contours count from the edge of the first cell. */
function around(cells: number): [number, number] {
  return [Math.ceil(cells - 0.5) - 1, Math.floor(cells - 0.5) + 1];
}

/** The parts of a line where all points pass, each at least two points long. */
function splitWhere(line: number[][], passes: (point: number[]) => boolean): number[][][] {
  const parts: number[][][] = [[]];
  for (const point of line) {
    if (passes(point)) parts.at(-1)?.push(point);
    else parts.push([]);
  }
  return parts.filter((part) => part.length > 1);
}

/** The contours count from the corner of the first cell, and the wind is in its middle. */
function onChart(grid: WindGrid, [column = 0, row = 0]: number[]): [number, number] {
  return [
    grid.westDeg + (column - 0.5) * grid.lonStepDeg,
    grid.southDeg + (row - 0.5) * grid.latStepDeg,
  ];
}
