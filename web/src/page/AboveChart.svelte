<script lang="ts">
  import { WARNINGS_CAN_COME, listAlarms, listShortNotices } from './alerts';
  import type { Answer } from './answer.svelte';
  import { DEPTH_BOX } from './depthTexts';
  import type { Session } from './session.svelte';
  import { describeWaiting } from './warningTexts';

  interface Props {
    session: Session;
    answer: Answer;
    /** Goes to a box of the logbook, or to its start. */
    onopen: (box?: string) => void;
  }
  const { session, answer, onopen }: Props = $props();

  const zone = $derived(session.startZoneOf(answer));
  const alarms = $derived(listAlarms(answer, zone));
  const isWaiting = $derived(answer.warnings !== null && describeWaiting(answer.warnings) !== '');
  const notices = $derived(
    listShortNotices(answer, {
      zone,
      isOutdated: session.isOutdated,
      isSearching: session.progress !== null,
    }),
  );
  /** Whether depth and bridges come first in these words. Their box is far down in the logbook. */
  const startsWithDepth = $derived(
    alarms.length === 0 &&
      !isWaiting &&
      !session.isOutdated &&
      !answer.basis.newRun &&
      !answer.basis.isFirst,
  );
</script>

<!-- Only on a phone, where the logbook is below the chart. The logbook says all of this in full, and
  to a screen reader as soon as it changes. -->
{#if alarms.length > 0 || isWaiting || notices.length > 0}
  <div class="notice above-chart">
    {#if alarms.length > 0}<p class="alarm"><b>{alarms[0]}</b></p>{/if}
    <p>
      {#if isWaiting}<b>{WARNINGS_CAN_COME}</b>{/if}
      {notices.join(' ')}
      <button
        type="button"
        class="plain"
        onclick={() => {
          onopen(startsWithDepth ? DEPTH_BOX : undefined);
        }}
      >
        {alarms.length > 1 ? `Read this and ${alarms.length - 1} more below` : 'Read more below'}
      </button>
    </p>
  </div>
{/if}
