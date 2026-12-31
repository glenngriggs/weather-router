<script lang="ts">
  import { formatDayTime, formatDuration, formatZone } from '../format/times';
  import { formatWaves, formatWind } from '../format/units';
  import type { DepartureTable } from '../planning/plan';
  import { nameDangers, nameLimits } from '../planning/routes';
  import type { Answer } from './answer.svelte';
  import type { Session } from './session.svelte';

  interface Props {
    session: Session;
    answer: Answer;
    table: DepartureTable;
  }
  const { session, answer, table }: Props = $props();

  const [startZone, finishZone] = $derived([
    session.startZoneOf(answer),
    session.finishZoneOf(answer),
  ]);
  const chosenUnixS = $derived(answer.basis.route?.departureUnixS);
  const { heightUnit } = $derived(session.settings);
</script>

<h3>Times to leave</h3>
<p class="small">Quick searches. Press a time to work out its route in full.</p>
{#if session.problem}
  <p class="small"><b>These times are from before.</b> They may be out of date.</p>
{/if}
<table aria-label="Times to leave">
  <thead>
    <tr>
      <th scope="col" class="text">Leave, {formatZone(answer.span.fromUnixS, startZone)}</th>
      <th scope="col" class="text">Limits</th>
      <th scope="col">Arrive, {formatZone(answer.span.untilUnixS, finishZone)}</th>
      <th scope="col">Time</th>
      <th scope="col">Max wind</th>
      <th scope="col">Waves</th>
      <th scope="col">Upwind</th>
    </tr>
  </thead>
  <tbody>
    {#each table.departures as departure (departure.departureUnixS)}
      {const { departureUnixS } = $derived(departure)}
      <tr class={{ best: departureUnixS === table.best?.departureUnixS }}>
        <th scope="row" class="text">
          <button
            type="button"
            class="plain"
            aria-pressed={departureUnixS === chosenUnixS}
            onclick={() => session.showDeparture(departureUnixS)}
          >
            {formatDayTime(departureUnixS, startZone)}
          </button>
          {departureUnixS === chosenUnixS ? '(on the chart)' : ''}
        </th>
        {#if departure.problem === null}
          {const { finishUnixS, summary } = $derived(departure)}
          <td class="text wrap">
            {[nameLimits(departure), ...nameDangers(departure)].join(', ')}
          </td>
          <td>{formatDayTime(finishUnixS, finishZone)}</td>
          <td>{formatDuration(finishUnixS - departureUnixS)}</td>
          <td>{formatWind(summary.strongestWindKn)}</td>
          <td>
            {summary.highestWavesM === null
              ? 'not known'
              : formatWaves(summary.highestWavesM, heightUnit)}
          </td>
          <td>{Math.round(summary.upwindShare * 100)}%</td>
        {:else}
          <td colspan="6" class="text wrap">{departure.problem}</td>
        {/if}
      </tr>
    {/each}
  </tbody>
</table>
