import type {
  ExpressionSpecification,
  LayerSpecification,
  Map,
  StyleSpecification,
} from 'maplibre-gl';
import { CHARTS_FOLDER, type LeastDepth } from '../land/landFolder';
import { collect } from './chartShapes';
import { UNKNOWN, WIND_STEPS_KN } from './shading';

/** The sources that Chart.svelte fills, from the bottom up. */
export const SHAPES = ['shading', 'grid', 'barbs', 'closed', 'reach', 'lines', 'marks'] as const;
export type ShapeName = (typeof SHAPES)[number];

const MAP_CREDIT =
  '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>, <a href="https://protomaps.com">Protomaps</a>';
const LABEL_FONT = ['B612 Regular'];
const LABEL_PX = 14;
const IS_LINE: ExpressionSpecification = ['==', ['geometry-type'], 'LineString'];
const IS_UNKNOWN: ExpressionSpecification = ['==', ['get', 'knots'], UNKNOWN];
const EDGES: ExpressionSpecification = ['all', IS_LINE, ['!', IS_UNKNOWN]];

export const SHALLOW = 'shallow';

/** The colors of the page are in styles.css and nowhere else. */
export function pageColor(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
}

export function chartStyle(): StyleSpecification {
  const folder = new URL(`${import.meta.env.BASE_URL}map/`, window.location.href).href;
  const shapes = SHAPES.map(
    (name) => [name, { type: 'geojson' as const, data: collect([]) }] as const,
  );
  return {
    version: 8,
    glyphs: `${folder}glyphs/{fontstack}/{range}.pbf`,
    sources: {
      map: { type: 'vector', url: `pmtiles://${folder}base.pmtiles`, attribution: MAP_CREDIT },
      ...Object.fromEntries(shapes),
    },
    layers: chartLayers(),
  };
}

/**
 * Draws the water that is too shallow, or takes it away again. NOAA's agreement has to be accepted
 * before. It lies above the land, because the rivers do, but there is no land in its file.
 */
export function drawShallow(map: Map, leastDepth: LeastDepth): void {
  if (map.getLayer(SHALLOW)) map.removeLayer(SHALLOW);
  if (map.getSource(SHALLOW)) map.removeSource(SHALLOW);
  if (leastDepth === 'off') return;
  const file = new URL(`${CHARTS_FOLDER}shallow-${leastDepth}.pmtiles`, window.location.href).href;
  map.addSource(SHALLOW, { type: 'vector', url: `pmtiles://${file}`, attribution: 'NOAA charts' });
  map.addLayer(
    {
      id: SHALLOW,
      type: 'fill',
      source: SHALLOW,
      'source-layer': 'earth',
      paint: { 'fill-color': pageColor(SHALLOW) },
    },
    'grid',
  );
}

/** From the bottom up. Called again when the page changes between day and night. */
export function chartLayers(): LayerSpecification[] {
  const [water, land, ink, gray, line, route, paper] = [
    'water',
    'land',
    'ink',
    'gray',
    'line',
    'route',
    'paper',
  ].map(pageColor) as [string, string, string, string, string, string, string];
  const routeWidthPx = parseFloat(pageColor('route-width'));
  const kindIs = (kind: string): ExpressionSpecification => ['==', ['get', 'kind'], kind];
  const label = (color: string, outline: string) => ({
    'text-color': color,
    'text-halo-color': outline,
    'text-halo-width': 2,
  });
  return [
    // The map file has no shapes for the sea, so the sea is the background.
    { id: 'sea', type: 'background', paint: { 'background-color': water } },
    {
      id: 'shading',
      type: 'fill',
      source: 'shading',
      filter: ['==', ['geometry-type'], 'Polygon'],
      paint: { 'fill-color': stepColors(), 'fill-antialias': false },
    },
    {
      id: 'shading edge',
      type: 'line',
      source: 'shading',
      filter: EDGES,
      paint: { 'line-color': line },
    },
    {
      id: 'end of the forecast',
      type: 'line',
      source: 'shading',
      filter: ['all', IS_LINE, IS_UNKNOWN],
      paint: { 'line-color': line, 'line-dasharray': [4, 4] },
    },
    // The land covers the inner half of this line. That also hides the edges of the map tiles, which
    // would look like borders. Seen from far away, thick lines around small islands run together.
    {
      id: 'coast',
      type: 'line',
      source: 'map',
      'source-layer': 'earth',
      paint: {
        'line-color': line,
        'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.8, 9, 2],
      },
    },
    {
      id: 'land',
      type: 'fill',
      source: 'map',
      'source-layer': 'earth',
      paint: { 'fill-color': land },
    },
    {
      id: 'inland water',
      type: 'fill',
      source: 'map',
      'source-layer': 'water',
      filter: ['==', ['geometry-type'], 'Polygon'],
      paint: { 'fill-color': water },
    },
    {
      id: 'grid',
      type: 'line',
      source: 'grid',
      paint: { 'line-color': line, 'line-dasharray': [1, 5] },
    },
    {
      id: 'barbs',
      type: 'symbol',
      source: 'barbs',
      layout: {
        'icon-image': ['get', 'picture'],
        'icon-rotate': ['get', 'fromDeg'],
        'icon-rotation-alignment': 'map',
        'icon-allow-overlap': true,
      },
    },
    {
      id: 'closed',
      type: 'line',
      source: 'closed',
      paint: { 'line-color': ink, 'line-width': 1.5, 'line-dasharray': [2, 2] },
    },
    { id: 'reach', type: 'line', source: 'reach', paint: { 'line-color': ink, 'line-width': 1.5 } },
    {
      id: 'thin lines',
      type: 'line',
      source: 'lines',
      filter: kindIs('thin'),
      paint: { 'line-color': gray },
    },
    {
      id: 'dashed lines',
      type: 'line',
      source: 'lines',
      filter: kindIs('dashed'),
      paint: { 'line-color': gray, 'line-dasharray': [6, 4] },
    },
    {
      id: 'laylines',
      type: 'line',
      source: 'lines',
      filter: kindIs('layline'),
      paint: { 'line-color': ink, 'line-dasharray': [1, 3] },
    },
    {
      id: 'edge of the best route',
      type: 'line',
      source: 'lines',
      filter: kindIs('best'),
      layout: { 'line-join': 'round' },
      paint: { 'line-color': paper, 'line-width': routeWidthPx + 4 },
    },
    {
      id: 'best route',
      type: 'line',
      source: 'lines',
      filter: kindIs('best'),
      layout: { 'line-join': 'round' },
      paint: { 'line-color': route, 'line-width': routeWidthPx },
    },
    {
      id: 'wind steps',
      type: 'symbol',
      source: 'shading',
      filter: EDGES,
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 300,
        'text-field': ['to-string', ['get', 'knots']],
        'text-font': LABEL_FONT,
        'text-size': LABEL_PX,
      },
      paint: label(ink, paper),
    },
    {
      id: 'grid labels',
      type: 'symbol',
      source: 'grid',
      filter: ['!', IS_LINE],
      layout: {
        'text-field': ['get', 'label'],
        'text-font': LABEL_FONT,
        'text-size': LABEL_PX,
        'text-rotate': ['get', 'turnDeg'],
      },
      paint: label(ink, paper),
    },
    {
      id: 'places',
      type: 'symbol',
      source: 'map',
      'source-layer': 'places',
      filter: ['==', ['get', 'kind'], 'locality'],
      layout: {
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
        'text-font': LABEL_FONT,
        'text-size': LABEL_PX,
        'symbol-sort-key': ['-', 0, ['coalesce', ['get', 'population_rank'], 0]],
        'text-padding': 12,
        // Next to the town if a mark of the route stands on it.
        'text-variable-anchor': ['center', 'right', 'left', 'bottom', 'top'],
        'text-radial-offset': 0.9,
      },
      paint: label(ink, pageColor('halo')),
    },
    // Nobody sees these. The last layer gets its room first, and no name or number lies under a mark,
    // which the page itself puts on the chart.
    {
      id: 'marks',
      type: 'symbol',
      source: 'marks',
      layout: {
        'text-field': 'O',
        'text-font': LABEL_FONT,
        'text-size': LABEL_PX,
        'text-allow-overlap': true,
      },
      paint: { 'text-opacity': 0 },
    },
  ];
}

function stepColors(): ExpressionSpecification {
  const steps = WIND_STEPS_KN.flatMap((knots) => [knots, pageColor(`wind-${knots}`)]);
  return [
    'match',
    ['get', 'knots'],
    UNKNOWN,
    pageColor('wind-unknown'),
    ...steps,
    'transparent',
  ] as unknown as ExpressionSpecification;
}
