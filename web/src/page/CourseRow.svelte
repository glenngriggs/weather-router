<script lang="ts">
  import PlaceField from './PlaceField.svelte';
  import type { Session } from './session.svelte';

  const { session }: { session: Session } = $props();
  const { form, settings } = $derived(session);
</script>

<!-- What only a race has: marks to round and areas to keep out of. -->
<div class="fields marks">
  {#each form.marks as mark, i (mark.id)}
    <div class="group" role="group" aria-label="Mark {i + 1}">
      <PlaceField field={mark} leastDepth={settings.leastDepth} label="Mark {i + 1}" />
      <select bind:value={mark.side} aria-label="Side of the boat">
        <option value="port">to port</option>
        <option value="starboard">to starboard</option>
        <option value="any">go through</option>
      </select>
      <button
        type="button"
        onclick={() => form.marks.splice(i, 1)}
        aria-label="Remove mark {i + 1}"
      >
        Remove
      </button>
    </div>
  {/each}
  {#each form.areas as area, i (area.id)}
    <div class="group" role="group" aria-label="Area {i + 1}">
      <label>
        Area {i + 1}
        <input class="corners" bind:value={area.text} placeholder="corners, with ; between them" />
      </label>
      <button
        type="button"
        onclick={() => form.areas.splice(i, 1)}
        aria-label="Remove area {i + 1}"
      >
        Remove
      </button>
    </div>
  {/each}
</div>
