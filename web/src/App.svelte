<script lang="ts">
  import boatJson from '../../tests/boats/made-up-trimaran.json?raw';
  import Chart from './chart/Chart.svelte';
  import { findRoute, type Limits, type RouteAnswer } from './engine/engine';

  const NO_LIMITS: Limits = {
    windKn: null,
    gustKn: null,
    waveHeightM: null,
    windOnTheBowKn: null,
    wavesOnTheBowM: null,
    wavesFromBehindM: null,
  };

  const start = $state({ latDeg: 41.89, lonDeg: -87.585 });
  const finish = $state({ latDeg: 45.843, lonDeg: -84.61 });
  let answer = $state<RouteAnswer>();
  let progress = $state('');
  let isRunning = $state(false);

  const hours = $derived(answer && (answer.finishUnixS - departureOf(answer)) / 3600);
  const arrival = $derived(answer && new Date(answer.finishUnixS * 1000).toUTCString());

  function departureOf({ track }: RouteAnswer): number {
    return track[0]?.timeUnixS ?? NaN;
  }

  async function route(event: SubmitEvent) {
    event.preventDefault();
    isRunning = true;
    answer = undefined;
    try {
      answer = await findRoute(
        {
          start: $state.snapshot(start),
          finish: $state.snapshot(finish),
          departureUnixS: Math.floor(Date.now() / 1000),
          boatJson: boatJson,
          limits: NO_LIMITS,
        },
        (text) => (progress = text),
      );
      progress = '';
    } catch (error) {
      progress = error instanceof Error ? error.message : String(error);
    } finally {
      isRunning = false;
    }
  }
</script>

<main>
  <form onsubmit={route}>
    <fieldset>
      <legend>From</legend>
      <label>
        Latitude
        <input type="number" step="any" min="-85" max="85" required bind:value={start.latDeg} />
      </label>
      <label>
        Longitude
        <input type="number" step="any" min="-180" max="180" required bind:value={start.lonDeg} />
      </label>
    </fieldset>
    <fieldset>
      <legend>To</legend>
      <label>
        Latitude
        <input type="number" step="any" min="-85" max="85" required bind:value={finish.latDeg} />
      </label>
      <label>
        Longitude
        <input type="number" step="any" min="-180" max="180" required bind:value={finish.lonDeg} />
      </label>
    </fieldset>
    <button disabled={isRunning}>Route a test boat, leaving now</button>
    <p role="status">{progress}</p>
  </form>
  <section aria-label="Chart"><Chart {start} {finish} track={answer?.track ?? []} /></section>
  {#if answer && hours !== undefined}
    <footer>
      <p>Arrives {arrival} after {hours.toFixed(1)} hours.</p>
      <p>
        Wind: {answer.runs
          .map(({ model, timeUnixS }) => `${model} ${new Date(timeUnixS * 1000).toISOString()}`)
          .join(', ')}
      </p>
      {#each answer.notices as notice (notice)}<p>{notice}</p>{/each}
    </footer>
  {/if}
</main>

<style>
  main {
    display: grid;
    grid-template-rows: auto 1fr auto;
    height: 100vh;
  }

  form {
    display: flex;
    flex-wrap: wrap;
    gap: 1em;
    align-items: end;
  }

  fieldset {
    border: 0;
  }
</style>
