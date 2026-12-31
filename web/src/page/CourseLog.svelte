<script lang="ts">
  import { formatDayTime, formatDayTimeZone, formatZone } from '../format/times';
  import { formatWind } from '../format/units';
  import type { Answer } from './answer.svelte';
  import { nextChange } from './courseChanges';
  import type { Session } from './session.svelte';

  const { session, answer }: { session: Session; answer: Answer } = $props();
  const { changes, basis } = $derived(answer);

  const zone = $derived(session.startZoneOf(answer));
  const next = $derived(nextChange(changes, answer.timeUnixS));
  const last = $derived(answer.track.at(-1));
</script>

{#if last}
  <h3>Log of the best route</h3>
  <table aria-label="Log of the best route">
    <thead>
      <tr>
        <th scope="col" class="text">Time, {formatZone(answer.span.fromUnixS, zone)}</th>
        <th scope="col">Heading</th>
        <th scope="col">Wind</th>
        <th scope="col" class="text">What to do</th>
      </tr>
    </thead>
    <tbody>
      {#each changes as change, i (change.timeUnixS)}
        <tr class={{ best: change === next }}>
          <th scope="row" class="text">{formatDayTime(change.timeUnixS, zone)}</th>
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
        <th scope="row" class="text">{formatDayTime(last.timeUnixS, zone)}</th>
        <td></td>
        <td>{formatWind(last.windKn)}</td>
        <td class="text wrap">
          Arrive, {formatDayTimeZone(last.timeUnixS, session.finishZoneOf(answer))}
        </td>
      </tr>
    </tbody>
  </table>
{/if}
