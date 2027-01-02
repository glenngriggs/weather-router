<script lang="ts">
  import * as maplibregl from 'maplibre-gl';
  import 'maplibre-gl/dist/maplibre-gl.css';
  import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
  import { Protocol } from 'pmtiles';
  import type { FeatureCollection } from 'geojson';
  import { untrack, type Snippet } from 'svelte';
  import { DEPTH_NAMES } from '../depth/depthNames';
  import type { AreaAnswer } from '../engine/engine';
  import type { LeastDepth } from '../land/landFolder';
  import type { Colors } from '../page/settings';
  import { boxAround } from '../passageArea';
  import type { Position } from '../position';
  import { barbName, drawBarb } from './barbs';
  import { areaOf, collect, gridLines, lineOf, outlineOf } from './chartShapes';
  import {
    chartLayers,
    chartStyle,
    SHALLOW,
    drawShallow,
    pageColor,
    type ShapeName,
  } from './chartStyle';
  import { shadeWind } from './shading';
  import { windAt, type WindGrid } from './windGrid';

  interface Props {
    colors: Colors;
    /** The chart moves to show these places whenever they change. */
    view: Position[];
    /** The chart also moves if one of these is out of sight or all of them are one small spot. */
    mustShow: Position[];
    best: Position[];
    others: { track: Position[]; isDashed: boolean }[];
    laylines: Position[][];
    closedAreas: Position[][];
    /** Water that is shallower on the charts is drawn in another color. */
    leastDepth?: LeastDepth;
    /** Where the boat can be, drawn as one outline. */
    reach: AreaAnswer[];
    wind: WindGrid | null;
    unixS: number;
    showsBarbs: boolean;
    showsShading: boolean;
    onpick: (place: Position) => void;
    /** Null if the pointer is not on the best route. */
    onhover: (place: Position | null) => void;
    /** What stands on the chart, such as the boat. */
    children: Snippet<[maplibregl.Map]>;
  }
  const {
    colors,
    view,
    mustShow,
    best,
    others,
    laylines,
    closedAreas,
    leastDepth = 'off',
    reach,
    wind,
    unixS,
    showsBarbs,
    showsShading,
    onpick,
    onhover,
    children,
  }: Props = $props();

  const BARB_EVERY_PX = 60;
  /** Below is room for three warnings under a point of the route, above the credit of the map. */
  const VIEW_PADDING_PX = { top: 48, right: 48, bottom: 96, left: 48 };
  const VIEW_MARGIN_NM = 2;
  const HOVER_PX = 12;
  const SPOT_PX = 60;
  /** A little less than A4 and Letter have between their margins. */
  const PAPER_WIDTH_PX = 680;
  const PIXEL_RATIO = Math.max(1, Math.round(window.devicePixelRatio));

  // Vite moves the worker of the map library, so it has to be told where it is.
  maplibregl.setWorkerUrl(workerUrl);
  maplibregl.addProtocol('pmtiles', new Protocol().tile);

  let map = $state.raw<maplibregl.Map>();
  let hasFailed = $state(false);
  let isShallowMissing = $state(false);
  /** Where barbs stand: evenly on the screen, over water only. */
  let barbPlaces = $state.raw<Position[]>([]);

  function showMap(container: HTMLDivElement) {
    let newMap: maplibregl.Map;
    try {
      newMap = new maplibregl.Map({
        container,
        style: chartStyle(),
        bounds: boundsOf(view),
        fitBoundsOptions: { padding: VIEW_PADDING_PX },
        attributionControl: { compact: false },
        // A chart has north at the top.
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
      });
    } catch {
      hasFailed = true;
      return;
    }
    newMap.touchZoomRotate.disableRotation();
    newMap.keyboard.disableRotation();
    newMap.setMissingStyleImageResolver((id) => {
      const picture = drawBarb(id, pageColor('gray'), PIXEL_RATIO);
      if (picture && !newMap.hasImage(id))
        newMap.addImage(id, picture, { pixelRatio: PIXEL_RATIO });
    });
    let hasMoved = true;
    newMap.on('move', () => (hasMoved = true));
    // Before that, the land is not there yet and barbs would stand on it.
    newMap.on('idle', () => {
      if (hasMoved) redrawView(newMap);
      hasMoved = false;
    });
    newMap.on('click', ({ lngLat }) => {
      onpick(toPosition(lngLat));
    });
    newMap.on('mousemove', ({ point }) => {
      onhover(nearestOnRoute(newMap, point));
    });
    newMap.on('mouseout', () => {
      onhover(null);
    });
    newMap.on('error', (event) => {
      if ('sourceId' in event && event.sourceId === SHALLOW) isShallowMissing = true;
      else console.error(event.error);
    });
    newMap.on('load', () => (map = newMap));
    return () => {
      newMap.remove();
    };
  }

  /**
   * The browser throws the picture of the map away once it is on the screen, and would print an empty
   * one. The boat and the names stand where they do on the screen, so the chart is printed as large
   * as it is there, or smaller as a whole if the paper is not as wide.
   */
  function preparePrint() {
    const container = map?.getContainer();
    const chart = container?.parentElement;
    if (!map || !container || !chart) return;
    const { clientWidth, clientHeight } = container;
    chart.style.setProperty('--print-width', `${clientWidth}px`);
    chart.style.setProperty('--print-height', `${clientHeight}px`);
    chart.style.setProperty('--print-zoom', String(Math.min(1, PAPER_WIDTH_PX / clientWidth)));
    map.redraw();
  }

  function boundsOf(places: Position[]): [number, number, number, number] | undefined {
    if (places.length === 0) return undefined;
    const { southDeg, westDeg, northDeg, eastDeg } = boxAround(places, VIEW_MARGIN_NM);
    return [westDeg, southDeg, eastDeg < westDeg ? eastDeg + 360 : eastDeg, northDeg];
  }

  function toPosition({ lng, lat }: maplibregl.LngLat): Position {
    return { latDeg: lat, lonDeg: new maplibregl.LngLat(lng, lat).wrap().lng };
  }

  function redrawView(on: maplibregl.Map) {
    const { clientWidth: width, clientHeight: height } = on.getContainer();
    const places: Position[] = [];
    for (let row = 0; (row + 0.5) * BARB_EVERY_PX < height; row++) {
      // Every other row is shifted, so that the barbs do not stand in columns.
      for (let x = (row % 2 === 0 ? 0.5 : 1) * BARB_EVERY_PX; x < width; x += BARB_EVERY_PX) {
        const point: [number, number] = [x, (row + 0.5) * BARB_EVERY_PX];
        const isLand = on.queryRenderedFeatures(point, { layers: ['land'] }).length > 0;
        if (!isLand) places.push(toPosition(on.unproject(point)));
      }
    }
    barbPlaces = places;
    const bounds = on.getBounds();
    const [southDeg, westDeg] = [bounds.getSouth(), bounds.getWest()];
    const box = { southDeg, westDeg, northDeg: bounds.getNorth(), eastDeg: bounds.getEast() };
    draw(on, 'grid', collect(gridLines(box)));
  }

  function draw(on: maplibregl.Map | undefined, name: ShapeName, shapes: FeatureCollection) {
    void on?.getSource<maplibregl.GeoJSONSource>(name)?.setData(shapes);
  }

  function nearestOnRoute(on: maplibregl.Map, pointer: maplibregl.Point): Position | null {
    let nearest: Position | null = null;
    let nearestPx = HOVER_PX;
    for (const place of best) {
      const awayPx = on.project([place.lonDeg, place.latDeg]).dist(pointer);
      if (awayPx < nearestPx) [nearest, nearestPx] = [place, awayPx];
    }
    return nearest;
  }

  const barbs = $derived(
    barbPlaces.flatMap((place) => {
      const here = wind && showsBarbs ? windAt(wind, place, unixS) : null;
      if (!here) return [];
      const picture = barbName(here.speedKn, place.latDeg, colors);
      return {
        type: 'Feature' as const,
        properties: { picture, fromDeg: here.fromDeg },
        geometry: { type: 'Point' as const, coordinates: [place.lonDeg, place.latDeg] },
      };
    }),
  );

  /** The page has its new colors before the chart hears of them. */
  function paint(on: maplibregl.Map | undefined, name: Colors) {
    if (document.documentElement.dataset.colors !== name) return;
    for (const layer of chartLayers()) {
      for (const [property, value] of Object.entries(layer.paint ?? {})) {
        on?.setPaintProperty(layer.id, property as 'fill-color', value as string);
      }
    }
  }

  $effect(() => {
    paint(map, colors);
    isShallowMissing = false;
    if (map) drawShallow(map, leastDepth);
  });

  $effect(() => {
    const bounds = boundsOf(view);
    if (bounds) map?.fitBounds(bounds, { padding: VIEW_PADDING_PX, animate: false });
  });

  $effect(() => {
    const bounds = boundsOf(mustShow);
    if (!map || !bounds) return;
    const [west, south, east, north] = bounds;
    const seen = map.getBounds();
    const isSeen = mustShow.every(({ latDeg, lonDeg }) =>
      [lonDeg, lonDeg + 360].some((lon) => seen.contains([lon, latDeg])),
    );
    const [from, to] = [map.project([west, south]), map.project([east, north])];
    const isSpot = mustShow.length > 1 && from.dist(to) < SPOT_PX;
    if (!isSeen || isSpot) map.fitBounds(bounds, { padding: VIEW_PADDING_PX, animate: false });
  });

  $effect(() => {
    draw(map, 'barbs', collect(barbs));
  });

  $effect(() => {
    draw(map, 'shading', wind && showsShading ? shadeWind(wind, unixS) : collect([]));
  });

  $effect(() => {
    draw(map, 'closed', collect(closedAreas.map(areaOf)));
  });

  $effect(() => {
    draw(map, 'reach', collect([outlineOf(reach)]));
  });

  $effect(() => {
    const lines = [
      ...others.map(({ track, isDashed }) => lineOf(track, isDashed ? 'dashed' : 'thin')),
      ...laylines.map((line) => lineOf(line, 'layline')),
      lineOf(best, 'best'),
    ];
    draw(map, 'lines', collect(lines));
  });
</script>

<svelte:window onbeforeprint={preparePrint} />

{#if hasFailed}
  <p class="notice">
    This browser cannot draw the chart, because WebGL is switched off. Type places by name or
    position. All results are in the logbook.
  </p>
{/if}
<div class="map" {@attach (element: HTMLDivElement) => untrack(() => showMap(element))}></div>
{#if map}{@render children(map)}{/if}
{#if leastDepth !== 'off' && !hasFailed}
  {#if isShallowMissing}
    <p class="depth-key missing">The shallow water could not be drawn here.</p>
  {:else}
    <p class="depth-key">
      shallower than {DEPTH_NAMES[leastDepth]} at low water, NOAA charts. Other water may have no chart.
    </p>
  {/if}
{/if}
