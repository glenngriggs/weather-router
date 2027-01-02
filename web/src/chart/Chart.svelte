<script lang="ts">
  import * as maplibregl from 'maplibre-gl';
  import 'maplibre-gl/dist/maplibre-gl.css';
  import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
  import { Protocol } from 'pmtiles';
  import type { Feature, FeatureCollection } from 'geojson';
  import { untrack, type Snippet } from 'svelte';
  import { DEPTH_NAMES } from '../depth/depthNames';
  import type { AreaAnswer } from '../engine/engine';
  import type { LeastDepth } from '../land/landFolder';
  import type { Colors } from '../page/settings';
  import { boxAround } from '../passageArea';
  import { normalizeLonDeg, type Position } from '../position';
  import type { LatLonBox } from '../weather/cropping';
  import { barbName, drawBarb } from './barbs';
  import { areaOf, collect, gridLines, gridNames, lineOf, outlineOf, pointOf } from './chartShapes';
  import {
    chartLayers,
    chartStyle,
    SHALLOW,
    drawShallow,
    pageColor,
    type ShapeName,
  } from './chartStyle';
  import { zoomToPaper } from './paper';
  import { shadeWind, type Scene } from './shading';
  import { windMapOf, type ChartWind, type WindMap } from './windMap';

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
    /** What stands on the chart on top of it. Names and numbers keep off these places. */
    marks?: Position[];
    /** Where the boat can be, drawn as one outline. */
    reach: AreaAnswer[];
    wind: ChartWind | null;
    unixS: number;
    showsBarbs: boolean;
    showsShading: boolean;
    /** What is on the chart once it stands still. */
    onsee?: (box: LatLonBox) => void;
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
    marks = [],
    reach,
    wind,
    unixS,
    showsBarbs,
    showsShading,
    onsee,
    onpick,
    onhover,
    children,
  }: Props = $props();

  const BARB_EVERY_PX = 60;
  /** From the left and from the bottom to the middle of the names of the grid. */
  const GRID_NAME_PX = 60;
  /** Below is room for three warnings under a point of the route, above the credit of the map. */
  const VIEW_PADDING_PX = { top: 48, right: 48, bottom: 96, left: 48 };
  const VIEW_MARGIN_NM = 2;
  const HOVER_PX = 12;
  const SPOT_PX = 60;
  /** The shading goes on for this share of the chart past each side, for moving it. */
  const BESIDE_SHARE = 0.25;
  /** Zoomed in further than this, the edges of the shading need finer steps. */
  const FINER_AFTER = 1.5;
  const PIXEL_RATIO = Math.max(1, Math.round(window.devicePixelRatio));

  // Vite moves the worker of the map library, so it has to be told where it is.
  maplibregl.setWorkerUrl(workerUrl);
  maplibregl.addProtocol('pmtiles', new Protocol().tile);

  let map = $state.raw<maplibregl.Map>();
  let hasFailed = $state(false);
  let isShallowMissing = $state(false);
  /** Where barbs stand: evenly on the screen, over water only. */
  let barbPlaces = $state.raw<Position[]>([]);
  /** For which the shading is drawn. */
  let scene = $state.raw<Scene | null>(null);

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
      const picture = drawBarb(
        id,
        { color: pageColor('gray'), halo: pageColor('paper') },
        PIXEL_RATIO,
      );
      if (picture && !newMap.hasImage(id))
        newMap.addImage(id, picture, { pixelRatio: PIXEL_RATIO });
    });
    let hasMoved = true;
    newMap.on('move', () => {
      hasMoved = true;
      // An effect below moves the map too, and must not run again because of this.
      untrack(() => {
        if (scene && !holds(scene, seenOn(newMap))) scene = sceneOn(newMap);
      });
    });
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
    chart.style.setProperty('--print-zoom', String(zoomToPaper(clientWidth)));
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
    const seen = seenOn(on);
    if (!scene || !holds(scene, seen) || isCoarse(scene, seen)) scene = sceneOn(on);
    onsee?.({
      ...seen,
      westDeg: normalizeLonDeg(seen.westDeg),
      eastDeg: normalizeLonDeg(seen.eastDeg),
    });
    const bounds = on.getBounds();
    const [southDeg, westDeg] = [bounds.getSouth(), bounds.getWest()];
    const box = { southDeg, westDeg, northDeg: bounds.getNorth(), eastDeg: bounds.getEast() };
    const lines = gridLines(box);
    const corner = on.unproject([GRID_NAME_PX, on.getContainer().clientHeight - GRID_NAME_PX]);
    const names = gridNames(lines, { latDeg: corner.lat, lonDeg: corner.lng });
    draw(on, 'grid', collect<Feature>([...lines, ...names]));
  }

  function seenOn(on: maplibregl.Map): Scene {
    const bounds = on.getBounds();
    const [westDeg, eastDeg] = [bounds.getWest(), bounds.getEast()];
    return {
      southDeg: bounds.getSouth(),
      northDeg: bounds.getNorth(),
      westDeg,
      eastDeg,
      pxPerDeg: on.getContainer().clientWidth / (eastDeg - westDeg),
    };
  }

  /** What is seen, and a part of the chart more on every side. */
  function sceneOn(on: maplibregl.Map): Scene {
    const { southDeg, northDeg, westDeg, eastDeg, pxPerDeg } = seenOn(on);
    const besideDeg = [northDeg - southDeg, eastDeg - westDeg].map((deg) => deg * BESIDE_SHARE);
    const [up = 0, right = 0] = besideDeg;
    return {
      southDeg: southDeg - up,
      northDeg: northDeg + up,
      westDeg: westDeg - right,
      eastDeg: eastDeg + right,
      pxPerDeg,
    };
  }

  function holds(one: Scene, other: Scene): boolean {
    return (
      one.southDeg <= other.southDeg &&
      one.northDeg >= other.northDeg &&
      one.westDeg <= other.westDeg &&
      one.eastDeg >= other.eastDeg
    );
  }

  function isCoarse(drawn: Scene, seen: Scene): boolean {
    return seen.pxPerDeg > FINER_AFTER * drawn.pxPerDeg;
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

  function barbsOf(now: WindMap, places: Position[], names: Colors): Feature[] {
    return places.flatMap((place) => {
      const here = now.at(place);
      if (!here) return [];
      return {
        type: 'Feature' as const,
        properties: {
          picture: barbName(here.speedKn, place.latDeg, names),
          fromDeg: here.fromDeg,
        },
        geometry: { type: 'Point' as const, coordinates: [place.lonDeg, place.latDeg] },
      };
    });
  }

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

  /**
   * The boat and the numbers follow the slider at once. The colors take longer, and come right after
   * the browser has shown those.
   */
  function afterNextFrame(work: () => void): () => void {
    let timer: ReturnType<typeof setTimeout>;
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(work);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }

  $effect(() => {
    const now = wind && { grids: wind, unixS };
    const [on, places, part] = [map, showsBarbs ? barbPlaces : [], showsShading ? scene : null];
    const names = colors;
    return afterNextFrame(() => {
      const windNow = now && windMapOf(now.grids, now.unixS);
      draw(on, 'barbs', collect(windNow ? barbsOf(windNow, places, names) : []));
      draw(on, 'shading', windNow && part ? shadeWind(windNow, part) : collect([]));
    });
  });

  $effect(() => {
    draw(map, 'marks', collect(marks.map(pointOf)));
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
