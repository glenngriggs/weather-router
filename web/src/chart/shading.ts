/** Wind speed as flat colors in fixed steps, like the depth steps of a chart. */

import { contours } from 'd3-contour';
import type { Feature, FeatureCollection, MultiLineString, MultiPolygon } from 'geojson';
import type { ChartWind, Raster, WindMap } from './windMap';

/** Where the chart ends. */
const LAST_LAT_DEG = 85;
/** Below the first step the water keeps its own color. */
export const WIND_STEPS_KN = [10, 15, 20, 25, 30, 40, 50];

type Step = Feature<MultiPolygon | MultiLineString, { knots: number }>;

/** The `knots` of the area for which there is no forecast, which must not look like calm. */
export const UNKNOWN = -1;

/** Corners on the edge of a step are this far apart, which the eye sees as a curve. */
const EDGE_PX = 8;

/** Rings with more corners than this are round enough. */
const FEW_CORNERS = 12;

/** The part of the chart to draw, and how wide a degree of longitude is on it. */
export interface Scene {
  southDeg: number;
  northDeg: number;
  /** West can be below -180. */
  westDeg: number;
  eastDeg: number;
  pxPerDeg: number;
}

/**
 * For each step a shape, inside the one before, and a line along its edge. There is no line where
 * only the forecast ends and not the wind. Between the points of the forecast the edges follow a
 * smooth curve, which the grid of `rasterFor` is fine enough to show.
 */
export function shadeWind(wind: WindMap, scene: Scene): FeatureCollection<Step['geometry']> {
  const grid = rasterFor(wind.grids, scene);
  const { rows, columns } = grid;
  const speeds = wind.speedsOn(grid);
  const highestKn = speeds.reduce((most, knots) => (knots > most ? knots : most), 0);
  const draw = contours().size([columns, rows]);
  const steps = WIND_STEPS_KN.filter((knots) => knots <= highestKn);
  // The library wants a list, and would copy any other one.
  const numbers = speeds as unknown as number[];
  const shapes = draw
    .thresholds(steps)(numbers)
    .map(({ value, coordinates }) => ({
      value,
      coordinates: coordinates.map((polygon) => polygon.map(roundSmall)),
    }));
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
  // Mostly there is wind on all of it, and then this takes no time.
  const isAllKnown = !speeds.some((knots) => Number.isNaN(knots));
  const known = isAllKnown
    ? [[frameOf(grid)]]
    : draw
        .thresholds([0])(numbers)
        .flatMap(({ coordinates }) => coordinates);
  return {
    type: 'FeatureCollection',
    features: [...outside(grid, known), ...features],
  };
}

/**
 * Every point of the fine grid around the route is in it, so that no small patch of strong wind is
 * lost, unless the points are so close on the screen that nobody could see it.
 */
export function rasterFor({ near, far }: ChartWind, scene: Scene): Raster {
  const pointPx = near.lonStepDeg * scene.pxPerDeg;
  const parts =
    pointPx > EDGE_PX ? Math.ceil(pointPx / EDGE_PX) : 1 / Math.floor(EDGE_PX / pointPx);
  const [latStepDeg, lonStepDeg] = [near.latStepDeg / parts, near.lonStepDeg / parts];
  const edges = [near, ...(far ? [far] : [])].map((grid) => {
    const westDeg = nearestTurn(grid.westDeg, near.westDeg);
    return {
      southDeg: grid.southDeg,
      westDeg,
      northDeg: grid.southDeg + (grid.rows - 1) * grid.latStepDeg,
      eastDeg: westDeg + (grid.columns - 1) * grid.lonStepDeg,
    };
  });
  const sceneWestDeg = nearestTurn(scene.westDeg, near.westDeg);
  const sceneEastDeg = sceneWestDeg + scene.eastDeg - scene.westDeg;
  const southDeg = Math.max(scene.southDeg, Math.min(...edges.map((edge) => edge.southDeg)));
  const northDeg = Math.min(scene.northDeg, Math.max(...edges.map((edge) => edge.northDeg)));
  const westDeg = Math.max(sceneWestDeg, Math.min(...edges.map((edge) => edge.westDeg)));
  const eastDeg = Math.min(sceneEastDeg, Math.max(...edges.map((edge) => edge.eastDeg)));
  const firstRow = Math.floor((southDeg - near.southDeg) / latStepDeg);
  const firstColumn = Math.floor((westDeg - near.westDeg) / lonStepDeg);
  return {
    southDeg: near.southDeg + firstRow * latStepDeg,
    westDeg: near.westDeg + firstColumn * lonStepDeg,
    latStepDeg,
    lonStepDeg,
    rows: Math.max(2, Math.ceil((northDeg - near.southDeg) / latStepDeg) - firstRow + 1),
    columns: Math.max(2, Math.ceil((eastDeg - near.westDeg) / lonStepDeg) - firstColumn + 1),
  };
}

/** The same longitude, or a full circle away, whichever is nearer to the other one. */
function nearestTurn(lonDeg: number, otherDeg: number): number {
  return lonDeg + Math.round((otherDeg - lonDeg) / 360) * 360;
}

/** All the world but the known parts, each of which is an outline with its holes. */
function outside(grid: Raster, known: number[][][][]): Step[] {
  const middleDeg = grid.westDeg + (grid.columns * grid.lonStepDeg) / 2;
  const [west, east] = [middleDeg - 180, middleDeg + 180];
  const world = [
    [west, -LAST_LAT_DEG],
    [east, -LAST_LAT_DEG],
    [east, LAST_LAT_DEG],
    [west, LAST_LAT_DEG],
    [west, -LAST_LAT_DEG],
  ];
  const toChart = (ring: number[][]) => ring.map((point) => onChart(grid, point));
  const outlines = known.flatMap(([outline]) => (outline ? [toChart(outline)] : []));
  const holes = known.flatMap(([, ...inside]) => inside.map((hole) => [toChart(hole)]));
  const properties = { knots: UNKNOWN };
  const area = [[world, ...outlines], ...holes];
  const edges = [...outlines, ...holes.flat()];
  return [
    { type: 'Feature', properties, geometry: { type: 'MultiPolygon', coordinates: area } },
    { type: 'Feature', properties, geometry: { type: 'MultiLineString', coordinates: edges } },
  ];
}

/**
 * A patch around a single point of the fine grid would be a diamond. Cutting its corners twice makes
 * it round, and the point stays inside.
 */
function roundSmall(ring: number[][]): number[][] {
  if (ring.length > FEW_CORNERS) return ring;
  return cutCorners(cutCorners(ring));
}

/** The first point of a ring is also its last one. */
function cutCorners(ring: number[][]): number[][] {
  const sides = ring.slice(1).map((to, i) => [ring[i] ?? to, to] as const);
  const between = ([[x = 0, y = 0], [toX = 0, toY = 0]]: (typeof sides)[number], share: number) => [
    x + share * (toX - x),
    y + share * (toY - y),
  ];
  const cut = sides.flatMap((side) => [between(side, 0.25), between(side, 0.75)]);
  return [...cut, ...cut.slice(0, 1)];
}

/** Around all of it, in the corners that the contours count from. */
function frameOf({ rows, columns }: Raster): number[][] {
  const [right, top] = [columns - 0.5, rows - 0.5];
  return [
    [0.5, 0.5],
    [0.5, top],
    [right, top],
    [right, 0.5],
    [0.5, 0.5],
  ];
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
function onChart(grid: Raster, [column = 0, row = 0]: number[]): [number, number] {
  return [
    grid.westDeg + (column - 0.5) * grid.lonStepDeg,
    grid.southDeg + (row - 0.5) * grid.latStepDeg,
  ];
}
