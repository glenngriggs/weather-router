<script lang="ts">
  import { missingPassageLimits, type PassageLimit } from '../planning/boats';
  import AmountField from './AmountField.svelte';
  import { describeLimits } from './answerTexts';
  import { limitsFor } from './boats';
  import type { Session } from './session.svelte';

  const { session }: { session: Session } = $props();
  const { settings, form, boat, ownLimits } = $derived(session);

  const NAMES: Record<PassageLimit, string> = {
    windKn: 'wind',
    gustKn: 'gusts',
    waveHeightM: 'waves',
  };
  const missing = $derived(missingPassageLimits(limitsFor(boat, ownLimits, form.mode)));

  function setLimit(name: PassageLimit, amount: number | null) {
    if (amount !== null)
      session.changeOwnLimits({ limits: { ...ownLimits.limits, [name]: amount } });
  }
</script>

{#if form.mode === 'race'}
  <p class="actions">
    A race has no limits. Look at the worst wind yourself.
    <button
      type="button"
      class="plain"
      onclick={() => {
        session.addMark();
      }}
    >
      Add a mark
    </button>
    <button
      type="button"
      class="plain"
      onclick={() => {
        session.addArea();
      }}
    >
      Add an area to keep out of
    </button>
  </p>
{:else}
  <p>
    Limits: {describeLimits(boat, ownLimits, settings.heightUnit)}.
    <a href="#boat">Change limits</a>
  </p>
  {#if form.mode === 'passage'}
    {#each missing as name (name)}
      <p class="ask">
        <label for="ask-{name}"><b>Set a limit for {NAMES[name]} first:</b></label>
        <AmountField
          id="ask-{name}"
          text=""
          unit={name === 'waveHeightM' ? settings.heightUnit : 'kn'}
          onamount={(amount: number | null) => {
            setLimit(name, amount);
          }}
        />
      </p>
    {/each}
  {/if}
{/if}
