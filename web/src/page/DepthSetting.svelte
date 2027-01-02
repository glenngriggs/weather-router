<script lang="ts">
  import { DEPTH_NAMES } from '../depth/depthNames';
  import type { LeastDepth } from '../land/landFolder';
  import { loadDrafts, type Drafts } from './boats';
  import ChartAgreement from './ChartAgreement.svelte';
  import { describeBoard, describeDrafts, describeKeel } from './depthTexts';
  import type { Session } from './session.svelte';

  const { session }: { session: Session } = $props();
  const { settings, boat, wantedDepth } = $derived(session);

  const shown = $derived(wantedDepth ?? settings.leastDepth);

  function describe(drafts: Drafts): { title: string; details: string } {
    const title = describeKeel(boat.name, drafts, shown) ?? '';
    return describeBoard(drafts, shown) ?? { title, details: '' };
  }

  function choose(leastDepth: LeastDepth) {
    session.changeLeastDepth(leastDepth);
  }
</script>

<fieldset>
  <legend>Depth, US waters only</legend>
  <label>
    Keep out of water shallower than
    <select class="short" bind:value={() => shown, choose}>
      {#each Object.entries(DEPTH_NAMES) as [depth, name] (depth)}
        <option value={depth}>{name}</option>
      {/each}
    </select>
  </label>
  {#await loadDrafts(boat) then drafts}
    <p>
      {describeDrafts(boat.name, drafts)} <b>{describe(drafts).title}</b>
      {describe(drafts).details}
    </p>
  {:catch error}
    <p>{error instanceof Error ? error.message : String(error)}</p>
  {/await}
  <p>
    The depth is that of NOAA’s charts at low water, with no margin for tide, waves or the boat. The
    water can be lower than on the chart: when the wind pushes it away, at very low tides, and on
    the Great Lakes when the lake level is low. Most of the time it is higher, and sailors who know
    a place and its tide may pass where the router does not go. That does not make it safe for you,
    and the router does not count on it.
  </p>
  <p>
    Where a chart gives a range, its shallow end counts. So 3 ft still closes water charted as 0 to
    6 ft, and 12 ft closes water charted as 2 to 5 m. Each route says where it was not checked.
  </p>
</fieldset>
{#if wantedDepth}
  <ChartAgreement
    onaccept={() => {
      session.acceptAgreement();
    }}
    onrefuse={() => {
      session.refuseAgreement();
    }}
  />
{/if}
