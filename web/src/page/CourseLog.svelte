<script lang="ts">
  import { nameLand } from '../depth/depthNames';
  import { formatDayTimeZone, timeColumn } from '../format/times';
  import { formatWind } from '../format/units';
  import type { Answer } from './answer.svelte';
  import { nextChange } from './courseChanges';
  import type { Session } from './session.svelte';

  const { session, answer }: { session: Session; answer: Answer } = $props();
  const { changes, basis } = $derived(answer);

  const zone = $derived(session.startZoneOf(answer));
  const next = $derived(nextChange(changes, answer.timeUnixS));
  const last = $derived(answer.track.at(-1));
  const time = $derived(
    timeColumn(
      'Time',
      [...changes, ...(last ? [last] : [])].map(({ timeUnixS }) => timeUnixS),
      zone,
    ),
  );
</script>

{#if last}
  <h3>Log of the best route</h3>
  <table aria-label="Log of the best route">
    <thead>
      <tr>
        <th scope="col" class="text">{time.heading}</th>
        <th scope="col">Heading</th>
        <th scope="col">Wind</th>
        <th scope="col" class="text">What to do</th>
      </tr>
    </thead>
    <tbody>
      {#each changes as change, i (change.timeUnixS)}
        <tr class={{ best: change === next }}>
          <th scope="row" class="text">{time.format(change.timeUnixS)}</th>
          <td>{session.heading(change.headingDeg, change, change.timeUnixS)}</td>
          <td>{formatWind(change.windKn)}</td>
          <td class="text wrap">
            {change === next ? 'Next: ' : ''}{change.action}{i === 0
              ? ` ${basis.from.label}`
              : `, ${session.near(change)}`}
          </td>
        </tr>
      {/each}
      <tr>
        <th scope="row" class="text">{time.format(last.timeUnixS)}</th>
        <td></td>
        <td>{formatWind(last.windKn)}</td>
        <td class="text wrap">
          Arrive, {formatDayTimeZone(last.timeUnixS, session.finishZoneOf(answer))}
        </td>
      </tr>
    </tbody>
  </table>
  <p class="small">
    The headings are averages up to the next change. Sailed as straight lines they can go over
    {nameLand(basis.plan.question.leastDepth)}.
  </p>
{/if}
