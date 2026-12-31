import type { StyleSpecification } from 'maplibre-gl';
import type { Position } from '../position';

const LAND = '#e9dfc3';
const WATER = '#ffffff';
const TEXT = '#1b1b1b';
const BEST_ROUTE = '#b0127b';

const CREDIT =
  '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>, <a href="https://protomaps.com">Protomaps</a>';

export function chartStyle(): StyleSpecification {
  const folder = new URL(`${import.meta.env.BASE_URL}map/`, window.location.href).href;
  return {
    version: 8,
    glyphs: `${folder}glyphs/{fontstack}/{range}.pbf`,
    sources: {
      map: { type: 'vector', url: `pmtiles://${folder}base.pmtiles`, attribution: CREDIT },
      route: { type: 'geojson', data: routeLine([]) },
    },
    layers: [
      // The map file has no shapes for the sea, so the sea is the background.
      { id: 'sea', type: 'background', paint: { 'background-color': WATER } },
      {
        id: 'land',
        type: 'fill',
        source: 'map',
        'source-layer': 'earth',
        paint: { 'fill-color': LAND },
      },
      {
        id: 'inland water',
        type: 'fill',
        source: 'map',
        'source-layer': 'water',
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': WATER },
      },
      {
        id: 'route',
        type: 'line',
        source: 'route',
        paint: { 'line-color': BEST_ROUTE, 'line-width': 2 },
      },
      {
        id: 'places',
        type: 'symbol',
        source: 'map',
        'source-layer': 'places',
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['B612 Regular'],
          'text-size': 12,
        },
        paint: { 'text-color': TEXT, 'text-halo-color': LAND, 'text-halo-width': 1 },
      },
    ],
  };
}

export function routeLine(track: Position[]) {
  return {
    type: 'Feature' as const,
    properties: {},
    geometry: {
      type: 'LineString' as const,
      coordinates: track.map(({ latDeg, lonDeg }) => [lonDeg, latDeg]),
    },
  };
}
