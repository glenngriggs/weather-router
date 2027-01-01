<script lang="ts">
  import { DEPTH_NAMES } from '../depth/depthNames';
  import type { LeastDepth } from '../land/landFolder';
  import { loadBoatFile } from './boats';
  import ChartAgreement from './ChartAgreement.svelte';
  import type { Session } from './session.svelte';
  import { AGREEMENT_DATE } from './settings';
  import { formatSpec } from './specTexts';

  const { session }: { session: Session } = $props();
  const { settings, boat } = $derived(session);

  /** Chosen, but the agreement is not accepted yet. */
  let wanted = $state<LeastDepth | null>(null);

  function choose(leastDepth: LeastDepth) {
    if (leastDepth === 'off' || settings.acceptedAgreement) session.changeLeastDepth(leastDepth);
    else wanted = leastDepth;
  }

  function accept() {
    settings.acceptedAgreement = AGREEMENT_DATE;
    session.changeLeastDepth(wanted ?? 'off');
    wanted = null;
  }

  async function loadDrafts() {
    const { specs } = await loadBoatFile(boat);
    const draft = (name: string) => {
      const spec = specs[name];
      return spec ? formatSpec(spec.chosen, spec.unit) : 'not known';
    };
    return `${draft('draft_board_down_m')} with the board down and ${draft('main_hull_draft_m')} with it up`;
  }
</script>

<fieldset>
  <legend>Depth, US waters only</legend>
  <label>
    Keep out of water shallower than
    <select class="short" bind:value={() => wanted ?? settings.leastDepth, choose}>
      {#each Object.entries(DEPTH_NAMES) as [depth, name] (depth)}
        <option value={depth}>{name}</option>
      {/each}
    </select>
  </label>
  {#await loadDrafts() then drafts}
    <p>The {boat.name} draws {drafts}.</p>
  {:catch error}
    <p>{error instanceof Error ? error.message : String(error)}</p>
  {/await}
  <p>
    The depth is that of NOAA’s charts at low water, with no margin for tide, waves or the boat.
    Each route says where it was not checked.
  </p>
</fieldset>
{#if wanted}
  <ChartAgreement onaccept={accept} onrefuse={() => (wanted = null)} />
{/if}
