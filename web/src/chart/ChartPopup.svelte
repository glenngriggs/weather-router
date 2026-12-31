<script lang="ts">
  import { Popup, type Map } from 'maplibre-gl';
  import { untrack, type Snippet } from 'svelte';
  import type { Position } from '../position';

  interface Props {
    map: Map;
    place: Position;
    onclose?: () => void;
    children: Snippet;
  }
  const { map, place, onclose, children }: Props = $props();

  const OFFSET_PX = 12;

  let popup = $state.raw<Popup>();

  function show(element: HTMLDivElement) {
    const newPopup = new Popup({
      closeButton: false,
      closeOnClick: false,
      focusAfterOpen: false,
      offset: OFFSET_PX,
      maxWidth: 'none',
    })
      .setLngLat([place.lonDeg, place.latDeg])
      .setDOMContent(element)
      .addTo(map);
    popup = newPopup;
    return () => {
      newPopup.remove();
    };
  }

  $effect(() => {
    popup?.setLngLat([place.lonDeg, place.latDeg]);
  });

  function closeOnEscape({ key }: KeyboardEvent) {
    if (key === 'Escape') onclose?.();
  }
</script>

<svelte:window onkeydown={closeOnEscape} />

<div {@attach (element: HTMLDivElement) => untrack(() => show(element))}>{@render children()}</div>
