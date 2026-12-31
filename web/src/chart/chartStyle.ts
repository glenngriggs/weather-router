import type { StyleSpecification } from 'maplibre-gl';
import type { Position } from '../position';

const LAND = '#e9dfc3';
const WATER = '#ffffff';
const TEXT = '#1b1b1b';
const BEST_ROUTE = '#b0127b';

const CREDIT =
  '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>, <a href="https://protomaps.com">Protomaps</a>';

/** Drawn from the coarsest file to the finest, so that detail covers the world map. */
const MAP_FILES = ['world-z6', 'great-lakes-z9'];

export function chartStyle(): StyleSpecification {
  const folder = new URL(`${import.meta.env.BASE_URL}map/`, window.location.href).href;
  return {
    version: 8,
    glyphs: `${folder}glyphs/{fontstack}/{range}.pbf`,
    sources: {
      ...Object.fromEntries(
        MAP_FILES.map((name) => [
          name,
          {
            type: 'vector' as const,
            url: `pmtiles://${folder}${name}.pmtiles`,
            attribution: CREDIT,
          },
        ]),
      ),
      route: { type: 'geojson', data: routeLine([]) },
    },
    layers: [
      { id: 'paper', type: 'background', paint: { 'background-color': WATER } },
      ...MAP_FILES.flatMap((source) => [
        {
          id: `${source} land`,
          type: 'fill' as const,
          source,
          'source-layer': 'earth',
          paint: { 'fill-color': LAND },
        },
        {
          id: `${source} water`,
          type: 'fill' as const,
          source,
          'source-layer': 'water',
          filter: ['==', ['geometry-type'], 'Polygon'] as ['==', ...unknown[]],
          paint: { 'fill-color': WATER },
        },
      ]),
      {
        id: 'route',
        type: 'line',
        source: 'route',
        paint: { 'line-color': BEST_ROUTE, 'line-width': 2 },
      },
      {
        id: 'places',
        type: 'symbol',
        source: 'world-z6',
        'source-layer': 'places',
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['B612 Regular'],
          'text-size': 12,
        },
        paint: { 'text-color': TEXT, 'text-halo-color': LAND, 'text-halo-width': 1 },
      },
    ],
  } as StyleSpecification;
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
