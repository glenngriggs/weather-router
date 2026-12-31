<script lang="ts">
  import type { Session } from './session.svelte';

  const { session }: { session: Session } = $props();
  const { progress, problem, shown } = $derived(session);
</script>

<!-- Always there, so that a screen reader hears when its text changes. -->
<div role="status">
  {#if progress}
    <div class="notice progress">
      {progress.text} …
      <progress value={progress.share ?? undefined} aria-label={progress.text}></progress>
      <button
        type="button"
        onclick={() => {
          session.stop();
        }}
      >
        Stop
      </button>
    </div>
  {/if}
</div>
{#if problem}
  <div class="notice" role="alert">
    <b>No new route.</b>
    {problem}
    {#if shown}The one shown here is from before.{/if}
  </div>
{/if}
