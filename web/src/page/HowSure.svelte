<script lang="ts">
  import { UTC, formatDayTimeZone, formatDuration, timeColumn } from '../format/times';
  import { percent } from '../planning/reasons';
  import type { Answer } from './answer.svelte';
  import { describeEnsembleWind, describeRuns, explainNone } from './answerTexts';
  import PartStatus from './PartStatus.svelte';
  import type { Session } from './session.svelte';

  const { session, answer }: { session: Session; answer: Answer } = $props();
  const { planner } = $derived(session);

  const BYTES_PER_MB = 1e6;

  /** Null if too many forecasts have no time at all. */
  const span = (seconds: number | null) => (seconds === null ? 'none' : formatDuration(seconds));

  const zone = $derived(session.finishZoneOf(answer));
  const trials = $derived(answer.trials.value);
  const runs = $derived(answer.runs.value);
  type Row = { problem: null; finishUnixS: number } | { problem: string };
  const arrivalsOf = (rows: Row[]) =>
    timeColumn(
      'Arrive',
      rows.flatMap((row) => (row.problem === null ? [row.finishUnixS] : [])),
      zone,
    );
  const trialArrivals = $derived(arrivalsOf(trials?.trials ?? []));
  const runArrivals = $derived(arrivalsOf(runs?.runs ?? []));
  const offer = $derived(answer.offer.value);
  const ensemble = $derived(answer.ensemble.value);
  const { mode } = $derived(answer.basis.plan.question);
  /** The other routes and the ensemble of an old answer would throw out the weather of a new one. */
  const isWaiting = $derived(session.progress !== null);
  const windTexts = $derived.by(() => {
    const { route } = answer.basis;
    if (!ensemble || !route) return [];
    return describeEnsembleWind(ensemble.windKn, route, answer.comparison.value?.others ?? []);
  });
  const none = $derived(explainNone(ensemble?.choices ?? [], mode));
</script>

<h3>What if</h3>
{#if answer.trials.state.kind === 'idle'}
  <p class="small">
    {answer.basis.spareS === null
      ? 'Comes after the other routes.'
      : 'Not worked out for a day sail.'}
  </p>
{/if}
<PartStatus state={answer.trials.state} name="With other wind or a slower boat" />
{#if trials}
  <table aria-label="What if">
    <thead>
      <tr>
        <th scope="col" class="text">If</th>
        <th scope="col">{trialArrivals.heading}</th>
        <th scope="col" class="text">Best way</th>
      </tr>
    </thead>
    <tbody>
      {#each trials.trials as trial (trial.name)}
        <tr>
          <th scope="row" class="text">{trial.name}</th>
          {#if trial.problem === null}
            <td>{trialArrivals.format(trial.finishUnixS)}</td>
            <td class="text wrap">
              {[trial.side, ...trial.faults].join(', ')}
            </td>
          {:else}
            <td colspan="2" class="text wrap">{trial.problem}</td>
          {/if}
        </tr>
      {/each}
    </tbody>
  </table>
  <p class="small">{trials.summary}</p>
{/if}

<h3>How sure is the route</h3>
{#if answer.offer.state.kind === 'idle'}
  <p class="small">
    <button type="button" disabled={isWaiting} onclick={() => answer.offerEnsemble(planner)}>
      Try it in 51 forecasts
    </button>
    First shows how large the download is.
  </p>
{/if}
<PartStatus state={answer.offer.state} name="Size of the ensemble" />
{#if offer && answer.ensemble.state.kind === 'idle'}
  <ul class="small list">
    {#each offer.notices as notice (notice)}<li>{notice}</li>{/each}
  </ul>
  <p class="small">
    The ECMWF ensemble run from {formatDayTimeZone(offer.runTimeUnixS, UTC)} is a download of
    {Math.max(1, Math.round(offer.downloadBytes / BYTES_PER_MB))} MB.
    <button type="button" disabled={isWaiting} onclick={() => answer.routeEnsemble(planner)}>
      Load it
    </button>
  </p>
{/if}
<PartStatus state={answer.ensemble.state} name="Ensemble" />
{#if ensemble}
  <p class="small">{windTexts.join(' ')}</p>
  <table aria-label="Ways to go in {ensemble.memberCount} forecasts">
    <thead>
      <tr>
        <th scope="col" class="text">Way</th>
        <th scope="col">Average</th>
        <th scope="col">8 in 10</th>
        <th scope="col">Worst</th>
        <th scope="col">Wins</th>
        <th scope="col">{mode === 'race' ? 'Arrives' : 'Inside limits'}</th>
      </tr>
    </thead>
    <tbody>
      {#each ensemble.choices as choice (choice.name)}
        <tr class={{ best: choice.name === ensemble.picked?.name }}>
          <th scope="row" class="text">{choice.name}</th>
          <td class="wrap">
            {span(choice.averageS)}{choice.averageS !== null &&
            choice.averagedMembers < ensemble.memberCount
              ? ` in ${choice.averagedMembers} of ${ensemble.memberCount}`
              : ''}
          </td>
          <td>{span(choice.eightInTenS)}</td>
          <td>{span(choice.worstS)}</td>
          <td>{percent(choice.winShare)}</td>
          <td>{percent(choice.insideLimitsShare)}</td>
        </tr>
      {/each}
    </tbody>
  </table>
  <ul class="small list">
    {#each [...ensemble.reasons, ...ensemble.notices] as line (line)}<li>{line}</li>{/each}
    {#if none}<li>{none}</li>{/if}
  </ul>
  {#if ensemble.choices.length > 1 && ensemble.route && ensemble.route !== answer.basis.route}
    <p class="small">
      <button
        type="button"
        onclick={() => {
          session.showPicked();
        }}
      >
        Put the way in bold on the chart
      </button>
    </p>
  {/if}
{/if}

<h3>How steady is the forecast</h3>
{#if answer.runs.state.kind === 'idle'}
  <p class="small">
    <button type="button" disabled={isWaiting} onclick={() => answer.compareRuns(planner)}>
      Compare the last forecast runs
    </button>
  </p>
{/if}
<PartStatus state={answer.runs.state} name="Last runs" />
{#if runs}
  <table aria-label="Last forecast runs">
    <thead>
      <tr>
        <th scope="col" class="text">Wind</th>
        <th scope="col">{runArrivals.heading}</th>
        <th scope="col" class="text">Best way</th>
      </tr>
    </thead>
    <tbody>
      {#each runs.runs as run, i (i)}
        <tr>
          <th scope="row" class="text wrap">{describeRuns(run.runs)}</th>
          {#if run.problem === null}
            <td>{runArrivals.format(run.finishUnixS)}</td>
            <td class="text wrap">{[run.side, ...run.faults].join(', ')}</td>
          {:else}
            <td colspan="2" class="text wrap">{run.problem}</td>
          {/if}
        </tr>
      {/each}
    </tbody>
  </table>
  <ul class="small list">
    {#each [runs.summary, ...runs.notices] as line (line)}<li>{line}</li>{/each}
  </ul>
{/if}
