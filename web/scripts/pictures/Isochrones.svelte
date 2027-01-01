<script lang="ts">
  import type { Map } from 'maplibre-gl';
  import Chart from '../../src/chart/Chart.svelte';
  import ChartMarker from '../../src/chart/ChartMarker.svelte';
  import type { Position } from '../../src/position';
  import type { Isochrone } from './isochrones';

  const { start, isochrones }: { start: Position; isochrones: Isochrone[] } = $props();

  const lines = $derived(isochrones.flatMap(({ lines }) => lines));
  const nothing = () => undefined;
</script>

<div id="isochrones" class="chart">
  <Chart
    colors="day"
    view={lines.flat()}
    mustShow={[start]}
    best={[]}
    others={lines.map((track) => ({ track, isDashed: false }))}
    laylines={[]}
    closedAreas={[]}
    reach={[]}
    wind={null}
    unixS={0}
    showsBarbs={false}
    showsShading={false}
    onpick={nothing}
    onhover={nothing}
  >
    {#snippet children(map: Map)}
      <ChartMarker {map} place={start}>
        <!-- Names of towns would be cut off at the edges of the picture. -->
        <span class="end" {@attach () => void map.setLayoutProperty('places', 'visibility', 'none')}
        ></span>
        <span class="label">Newport</span>
      </ChartMarker>
      {#each isochrones as { hours, label } (hours)}
        <ChartMarker {map} place={label}><span class="label">{hours} h</span></ChartMarker>
      {/each}
    {/snippet}
  </Chart>
</div>

<style>
  #isochrones {
    width: 820px;
    height: 480px;
  }
</style>
