<script lang="ts">
  import type { Map } from 'maplibre-gl';
  import type { Snippet } from 'svelte';
  import { createSubscriber } from 'svelte/reactivity';
  import type { Position } from '../position';
  import { fitsOnLeft, makeWay } from './makeWay';

  /** A label that makes way for the boat, which is drawn on top of it, and stays on the chart. */
  interface Props {
    map: Map;
    place: Position;
    boat: Position | null;
    /** As long as there is room. */
    isLeftBetter: boolean;
    children: Snippet;
  }
  const { map, place, boat, isLeftBetter, children }: Props = $props();

  let widthPx = $state(0);
  const followMap = $derived(
    createSubscriber((update) => {
      map.on('move', update);
      return () => map.off('move', update);
    }),
  );
  const from = $derived.by(() => {
    followMap();
    return map.project([place.lonDeg, place.latDeg]);
  });
  const isOnLeft = $derived(
    fitsOnLeft(
      { fromLeftPx: from.x, chartPx: map.getContainer().clientWidth },
      widthPx,
      isLeftBetter,
    ),
  );
  const downPx = $derived.by(() => {
    if (!boat) return 0;
    const to = map.project([boat.lonDeg, boat.latDeg]);
    return makeWay({ eastPx: to.x - from.x, downPx: to.y - from.y }, widthPx, isOnLeft);
  });
</script>

<span
  class={{ label: true, left: isOnLeft }}
  style:translate="0 {downPx}px"
  bind:offsetWidth={widthPx}
>
  {@render children()}
</span>
