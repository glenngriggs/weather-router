<script lang="ts">
  import { Marker, type Map } from 'maplibre-gl';
  import { untrack, type Snippet } from 'svelte';
  import type { Position } from '../position';

  interface Props {
    map: Map;
    place: Position;
    /** From true north. */
    headingDeg?: number;
    /** Left out, the marker stays where it is. */
    ondrag?: (place: Position) => void;
    children: Snippet;
  }
  const { map, place, headingDeg = 0, ondrag, children }: Props = $props();

  let marker = $state.raw<Marker>();

  function show(element: HTMLDivElement) {
    const newMarker = new Marker({
      element,
      draggable: ondrag !== undefined,
      rotationAlignment: 'map',
    })
      .setLngLat([place.lonDeg, place.latDeg])
      .addTo(map);
    newMarker.on('dragend', () => {
      const { lat, lng } = newMarker.getLngLat().wrap();
      ondrag?.({ latDeg: lat, lonDeg: lng });
    });
    marker = newMarker;
    return () => {
      newMarker.remove();
    };
  }

  $effect(() => {
    marker?.setLngLat([place.lonDeg, place.latDeg]).setRotation(headingDeg);
  });
</script>

<div {@attach (element: HTMLDivElement) => untrack(() => show(element))}>{@render children()}</div>
