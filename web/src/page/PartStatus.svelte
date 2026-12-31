<script lang="ts" generics="Value">
  import type { PartState } from './part.svelte';

  /** What it is, at the start of a sentence, such as "Other routes". */
  const { state, name }: { state: PartState<Value>; name: string } = $props();
</script>

{#if state.kind === 'loading'}
  {const { text, share } = $derived(state.progress)}
  <div class="small progress">
    <span role="status">{name}: {text} …</span>
    {#if share !== null}<progress value={share} aria-label={name}></progress>{/if}
  </div>
{:else if state.kind === 'failed'}
  <p class="small" role="status">{name}: {state.problem}</p>
{/if}
