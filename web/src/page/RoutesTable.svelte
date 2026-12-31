<script lang="ts">
  import { formatDayTime, formatDuration, formatZone } from '../format/times';
  import { formatWind } from '../format/units';
  import type { Route } from '../planning/plan';
  import { nameDangers } from '../planning/routes';
  import type { Answer } from './answer.svelte';
  import type { Session } from './session.svelte';

  const { session, answer, best }: { session: Session; answer: Answer; best: Route } = $props();

  const zone = $derived(session.finishZoneOf(answer));
  const others = $derived(answer.comparison.value?.others ?? []);
</script>

{#snippet cells(name: string, key: string, route: Route)}
  {const { departureUnixS, finishUnixS, summary, brokenLimits } = $derived(route)}
  <th scope="row" class="text wrap">
    <i class="key {key}"></i>{[name, ...nameDangers(route)].join(', ')}
  </th>
  <td>{formatDayTime(finishUnixS, zone)}</td>
  <td>{formatDuration(finishUnixS - departureUnixS)}</td>
  <td>{Math.round(summary.sailedNm)}</td>
  <td>{formatWind(summary.strongestWindKn)}{brokenLimits.length > 0 ? ', breaks limits' : ''}</td>
  <td>{Math.round(summary.upwindShare * 100)}%</td>
{/snippet}

<table aria-label="Routes">
  <thead>
    <tr>
      <th scope="col" class="text">Route</th>
      <th scope="col">Arrive, {formatZone(best.finishUnixS, zone)}</th>
      <th scope="col">Time</th>
      <th scope="col">Miles</th>
      <th scope="col">Max wind</th>
      <th scope="col">Upwind</th>
    </tr>
  </thead>
  <tbody>
    <tr class="best">{@render cells('Best', 'route', best)}</tr>
    {#each others as { name, route, problem }, i (name)}
      {const key = $derived(i === 0 ? 'dashed' : '')}
      <tr>
        {#if route}
          {@render cells(name, key, route)}
        {:else}
          <th scope="row" class="text"><i class="key {key}"></i>{name}</th>
          <td colspan="5" class="text wrap">{problem}</td>
        {/if}
      </tr>
    {/each}
  </tbody>
</table>
