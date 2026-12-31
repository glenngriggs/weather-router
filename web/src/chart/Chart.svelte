<script lang="ts">
  import * as maplibregl from 'maplibre-gl';
  import 'maplibre-gl/dist/maplibre-gl.css';
  import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
  import { Protocol } from 'pmtiles';
  import type { Position } from '../position';
  import { chartStyle, routeLine } from './chartStyle';

  interface Props {
    start: Position;
    finish: Position;
    track: Position[];
  }
  const { start, finish, track }: Props = $props();

  // Vite moves the worker of the map library, so it has to be told where it is.
  maplibregl.setWorkerUrl(workerUrl);
  maplibregl.addProtocol('pmtiles', new Protocol().tile);

  let map = $state.raw<maplibregl.Map>();

  function showMap(container: HTMLDivElement) {
    const newMap = new maplibregl.Map({
      container,
      style: chartStyle(),
      bounds: boundsOf([start, finish]),
      fitBoundsOptions: { padding: 60 },
    });
    newMap.on('load', () => {
      map = newMap;
    });
    return () => {
      newMap.remove();
    };
  }

  function drawTrack() {
    void map?.getSource<maplibregl.GeoJSONSource>('route')?.setData(routeLine(track));
  }

  function boundsOf(points: Position[]): maplibregl.LngLatBoundsLike {
    const lons = points.map(({ lonDeg }) => lonDeg);
    const lats = points.map(({ latDeg }) => latDeg);
    return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
  }

  $effect(drawTrack);
</script>

<div class="chart" {@attach showMap}></div>

<style>
  .chart {
    height: 100%;
  }
</style>
