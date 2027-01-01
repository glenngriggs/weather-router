<script lang="ts">
  import { formatDuration, timeColumn } from '../format/times';
  import { formatWaves, formatWind } from '../format/units';
  import type { DepartureTable } from '../planning/plan';
  import { nameDangers, nameLimits } from '../planning/routes';
  import type { Answer } from './answer.svelte';
  import { nameDepth } from './depthTexts';
  import type { Session } from './session.svelte';

  interface Props {
    session: Session;
    answer: Answer;
    table: DepartureTable;
  }
  const { session, answer, table }: Props = $props();

  const leave = $derived(
    timeColumn(
      'Leave',
      table.departures.map(({ departureUnixS }) => departureUnixS),
      session.startZoneOf(answer),
    ),
  );
  const arrive = $derived(
    timeColumn(
      'Arrive',
      table.departures.flatMap((one) => (one.problem === null ? [one.finishUnixS] : [])),
      session.finishZoneOf(answer),
    ),
  );
  const chosenUnixS = $derived(answer.basis.route?.departureUnixS);
  const { leastDepth } = $derived(answer.basis.plan.question);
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
      <th scope="col" class="text">{leave.heading}</th>
      <th scope="col" class="text">Limits</th>
      <th scope="col">{arrive.heading}</th>
      <th scope="col">Time</th>
      <th scope="col">Max wind</th>
      <th scope="col">Waves</th>
      <th scope="col">Upwind</th>
    </tr>
  </thead>
  <tbody>
    {#each table.departures as departure, i (departure.departureUnixS)}
      {const { departureUnixS } = $derived(departure)}
      <tr class={{ best: departureUnixS === table.best?.departureUnixS }}>
        <th scope="row" class="text wrap">
          <button
            type="button"
            class="plain"
            aria-pressed={departureUnixS === chosenUnixS}
            onclick={() => session.showDeparture(departureUnixS)}
          >
            {leave.format(departureUnixS)}
          </button>
          {departureUnixS === chosenUnixS ? '(on the chart)' : ''}
        </th>
        {#if departure.problem === null}
          {const { finishUnixS, summary } = $derived(departure)}
          <td class="text wrap">
            {[
              nameLimits(departure),
              ...nameDangers(departure),
              ...nameDepth(answer.departureDepths.value?.[i], {
                leastDepth,
                lengthNm: summary.sailedNm,
              }),
            ].join(', ')}
          </td>
          <td>{arrive.format(finishUnixS)}</td>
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
