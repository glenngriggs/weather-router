<script lang="ts">
  import { BOAT_SHAPES, drawBoat, drawCockpit, drawNets } from './boatShapes';

  /** The boat from above with its bow up. Its name or its place always stands next to it. */
  const { id }: { id: string } = $props();

  const LENGTH_PX = 24;
  /** With room for the outline on all sides. */
  const SIZE_PX = LENGTH_PX + 4;
  const shape = $derived(BOAT_SHAPES[id]);
</script>

{#if shape}
  <svg
    class="boat-mark"
    width={SIZE_PX}
    height={SIZE_PX}
    viewBox="{-SIZE_PX / 2} {-SIZE_PX / 2} {SIZE_PX} {SIZE_PX}"
    aria-hidden="true"
  >
    <path d={drawBoat(shape, LENGTH_PX)} />
    <path class="nets" d={drawNets(shape, LENGTH_PX)} />
    <path class="hulls" d={drawBoat(shape, LENGTH_PX)} />
    <path class="cockpit" d={drawCockpit(shape, LENGTH_PX)} />
  </svg>
{/if}
