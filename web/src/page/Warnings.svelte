<script lang="ts">
  import type { Answer } from './answer.svelte';
  import type { Session } from './session.svelte';
  import { describeWaiting, describeWarnings, type WarningText } from './warningTexts';

  const { session, answer }: { session: Session; answer: Answer } = $props();

  const { warnings, basis } = $derived(answer);
  const waiting = $derived(warnings && describeWaiting(warnings));
  const texts = $derived(
    warnings &&
      describeWarnings(warnings, session.startZoneOf(answer), basis.plan.question.closedAreas),
  );
</script>

{#snippet warning({ title, text, url }: WarningText)}
  <p class="notice">
    <b>{title}</b>
    {text}
    {#if url}<a href={url}>Read it at the source</a>{/if}
  </p>
{/snippet}

<h3>Warnings</h3>
{#if texts}
  {#each texts.onRoute as one (one)}{@render warning(one)}{/each}
  {#if session.problem}
    <p class="small">These are the warnings from before. They may be out of date.</p>
  {:else if waiting}
    <p class="small" role="status">{waiting}</p>
  {:else if texts.onRoute.length === 0}
    <p class="small">
      {texts.notChecked.length === 0
        ? 'No official warning was found for this route.'
        : 'No official warning was found in what could be checked.'}
    </p>
  {/if}
  {#if texts.thunderstorms}<p class="small">{texts.thunderstorms}</p>{/if}
  {#if texts.notChecked.length > 0}
    <h4>Not checked</h4>
    <ul class="small list">
      {#each texts.notChecked as gap (gap)}<li>{gap}</li>{/each}
    </ul>
  {/if}
  {#if texts.atOtherTimes.length > 0}
    <h4>In force before or after the boat is there</h4>
    {#each texts.atOtherTimes as one (one)}{@render warning(one)}{/each}
  {/if}
{:else if basis.isFirst}
  <p class="small">Warnings come with the full route.</p>
{:else}
  <p class="small">
    Warnings were not checked for this example. Press Route for a forecast of today with them.
  </p>
{/if}
