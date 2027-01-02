<script lang="ts">
  import { METERS_PER_FOOT } from '../format/units';
  import type { Limits } from '../engine/engine';
  import { performanceOf } from '../planning/boats';
  import AmountField from './AmountField.svelte';
  import BoatIcon from './BoatIcon.svelte';
  import {
    BOATS,
    explainFactors,
    explainGrade,
    gradeOf,
    loadBoatFile,
    loadTable,
    type Boat,
  } from './boats';
  import { toCsv, toPol } from './exports';
  import type { SpeedTable } from './laylines';
  import PolarChart from './PolarChart.svelte';
  import { saveFile } from './saveFile';
  import type { Session } from './session.svelte';
  import { describeSource, formatSpec, nameSpec } from './specTexts';

  const { session }: { session: Session } = $props();
  const { boat, form, settings, ownLimits } = $derived(session);

  const LIMITS: { name: keyof Limits; label: string; isWaves: boolean }[] = [
    { name: 'windKn', label: 'Wind', isWaves: false },
    { name: 'gustKn', label: 'Gusts', isWaves: false },
    { name: 'waveHeightM', label: 'Waves', isWaves: true },
    { name: 'windOnTheBowKn', label: 'Wind on the bow', isWaves: false },
    { name: 'wavesOnTheBowM', label: 'Waves on the bow', isWaves: true },
    { name: 'wavesFromBehindM', label: 'Waves from behind', isWaves: true },
  ];
  /** Where the boat sails slower than the first one, it motors at the second. */
  const FIRST_MOTORING = { belowKn: 3, speedKn: 5 };

  /** The file in boats/data, as far as this page needs it. */
  interface BoatTable extends SpeedTable {
    sail_change_cost_s: number;
  }

  let isLoaded = $state(false);
  const mode = $derived(isLoaded ? 'passage' : 'race');
  const guesses = $derived(performanceOf(boat.check, 'race').isGuessed);

  async function load(chosen: Boat, weight: 'race' | 'passage') {
    const [table, file] = await Promise.all([loadTable(chosen, weight), loadBoatFile(chosen)]);
    return { table: JSON.parse(table) as BoatTable, file };
  }

  const metersPerUnit = $derived(settings.heightUnit === 'ft' ? METERS_PER_FOOT : 1);

  /** What stands in a field: the sailor's own limit, else the one of the manual. */
  function limitText(name: keyof Limits, isWaves: boolean): string {
    const manual = isPassageLimit(name) ? boat.startingLimits[name].value : null;
    const value = ownLimits.limits[name] ?? manual;
    if (value === null) return '';
    return String(Number((isWaves ? value / metersPerUnit : value).toFixed(1)));
  }

  /** An empty field goes back to the manual. */
  function setLimit(name: keyof Limits, amount: number | null) {
    const others = Object.entries(ownLimits.limits).filter(([other]) => other !== name);
    const own = amount === null ? [] : [[name, amount]];
    const limits = Object.fromEntries([...others, ...own]) as Partial<Limits>;
    session.changeOwnLimits({ limits });
  }

  function isPassageLimit(name: keyof Limits): name is keyof Boat['startingLimits'] {
    return name in boat.startingLimits;
  }

  function setMotoring(change: Partial<typeof FIRST_MOTORING>) {
    const motoring = { ...(ownLimits.motoring ?? FIRST_MOTORING), ...change };
    // The engine is never slower than the speed at which it takes over.
    const speedKn = Math.max(motoring.belowKn, motoring.speedKn);
    session.changeOwnLimits({ motoring: { ...motoring, speedKn } });
  }
</script>

{#snippet sourceOf(source: string)}
  {const { text, url } = $derived(describeSource(source))}
  {#if url}<a href={url}>{text}</a>{:else}{text}{/if}
{/snippet}

<header class="bar">
  <h1><BoatIcon id={boat.id} /> {boat.name}, {gradeOf(boat.check)}</h1>
  <p class="fields">
    <label>
      Boat
      <select bind:value={form.boatId}>
        {#each BOATS as { id, name } (id)}<option value={id}>{name}</option>{/each}
      </select>
    </label>
    <a href="#chart">Back to the chart</a>
  </p>
</header>
<main class="boat-page" id="main" tabindex="-1">
  {#await load(boat, mode)}
    <p role="status">Loading the {boat.name} …</p>
  {:then { table, file }}
    <section aria-label="Boat speed">
      {#if boat.hasFixedKeel}
        <p>One hull with a fixed keel. {boat.version}. {file.version_why}</p>
      {:else}
        <p>Trimaran, {boat.version}.</p>
      {/if}
      <p><b>{explainGrade(boat)}</b></p>
      <label class="small stack">
        <input type="checkbox" bind:checked={isLoaded} />
        Loaded for cruising, as in Passage, Departure and Day sail, not at racing weight
      </label>
      <PolarChart {table} name={boat.name} />
      <p class="small">
        Too close: the boat cannot sail that close to the wind. No sails: the wind is so strong that
        we know of no sails the boat can safely carry on that heading. The router goes there only if
        there is no other way, and then says so. Between the lines of the table it blends.
      </p>
      <p class="small">
        <button
          type="button"
          onclick={() => {
            saveFile(`${boat.id}-${mode}.csv`, 'text/csv', toCsv(table));
          }}
        >
          Save as CSV
        </button>
        <button
          type="button"
          onclick={() => {
            saveFile(`${boat.id}-${mode}.pol`, 'text/plain', toPol(table));
          }}
        >
          Save as .pol
        </button>
      </p>
    </section>
    <section aria-label="Limits, specs and checks">
      <p>
        Boat speeds are worked out from each boat's published specs and checked against public race
        results where we could find enough. We do not use ORC data or handicap ratings, so real
        boats may be faster or slower.
      </p>
      <h2 id="limits">Limits for Passage, Departure and Day sail</h2>
      <table aria-label="Limits">
        <thead>
          <tr>
            <th scope="col" class="text">Limit</th>
            <th scope="col">Value</th>
            <th scope="col" class="text">Source</th>
          </tr>
        </thead>
        <tbody>
          {#each LIMITS as { name, label, isWaves } (name)}
            {const manual = $derived(isPassageLimit(name) ? boat.startingLimits[name] : null)}
            <tr>
              <th scope="row" class="text"><label for="limit-{name}">{label}</label></th>
              <td>
                <AmountField
                  id="limit-{name}"
                  text={limitText(name, isWaves)}
                  unit={isWaves ? settings.heightUnit : 'kn'}
                  onamount={(amount: number | null) => {
                    setLimit(name, amount);
                  }}
                />
              </td>
              <td class="text wrap">
                {#if ownLimits.limits[name] !== undefined}Set by you.{/if}
                {#if manual}
                  {manual.why}
                  {#if manual.source}{@render sourceOf(manual.source)}{/if}
                {:else if ownLimits.limits[name] === undefined}
                  Not needed. Set it if you want it.
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
      <p class="small">
        Passage needs a number for wind, gusts and waves, Departure and Day sail for wind and gusts.
        Empty a field to go back to the one of our source, if it has one.
      </p>
      <div class="small stack">
        <label>
          <input
            type="checkbox"
            checked={ownLimits.avoidsNightArrival}
            onchange={({ currentTarget }) => {
              session.changeOwnLimits({ avoidsNightArrival: currentTarget.checked });
            }}
          />
          Arrive in daylight only
        </label>
        <label>
          <input
            type="checkbox"
            checked={ownLimits.motoring !== null}
            onchange={({ currentTarget }) => {
              session.changeOwnLimits({ motoring: currentTarget.checked ? FIRST_MOTORING : null });
            }}
          />
          Use the engine in light wind
        </label>
        {#if ownLimits.motoring}
          <p>
            <label for="motor-below">where the boat sails slower than</label>
            <AmountField
              id="motor-below"
              text={String(ownLimits.motoring.belowKn)}
              unit="kn"
              onamount={(amount: number | null) => {
                setMotoring({ belowKn: amount ?? FIRST_MOTORING.belowKn });
              }}
            />
          </p>
          <p>
            <label for="motor-speed">at</label>
            <AmountField
              id="motor-speed"
              text={String(ownLimits.motoring.speedKn)}
              unit="kn"
              onamount={(amount: number | null) => {
                setMotoring({ speedKn: amount ?? FIRST_MOTORING.speedKn });
              }}
            />
          </p>
        {/if}
      </div>

      <h2>How much of the table we use</h2>
      <p class="small">
        Race {Math.round(boat.check.performance.race * 100)} percent, Passage and Departure
        {Math.round(boat.check.performance.passage * 100)} percent, Day sail
        {Math.round(boat.check.performance.day_sail * 100)} percent.
        {guesses
          ? 'All three are guesses.'
          : 'Race comes from the results below. The other two are less by a guess, for a small crew.'}
        <b>{explainFactors(boat)}</b>
      </p>

      <h2>Race results</h2>
      {#if boat.check.races.length > 0}
        <p class="small">
          Real time next to the time from the table alone, in the wind of that day. Over 1 the real
          boats took longer.
        </p>
        <table class="races" aria-label="Race results">
          <thead>
            <tr>
              <th scope="col" class="text">Race</th>
              <th scope="col">Year</th>
              <th scope="col" class="text">Course</th>
              <th scope="col">Boats</th>
              <th scope="col">Real / table</th>
            </tr>
          </thead>
          <tbody>
            {#each boat.check.races as { event, year, course, boats, real_over_table_time }, i (i)}
              <tr>
                <th scope="row" class="text">{event.replaceAll('-', ' ')}</th>
                <td>{year}</td>
                <td class="text wrap">{course.replaceAll('-', ' ')}</td>
                <td>{boats}</td>
                <td>{real_over_table_time.toFixed(2)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      {:else}
        <p class="small">We found none that we could use.</p>
      {/if}

      <h2>Sails, true wind</h2>
      <table aria-label="Sails">
        <thead>
          <tr>
            <th scope="col" class="text">Sails</th>
            <th scope="col">Down above</th>
            <th scope="col">When racing</th>
          </tr>
        </thead>
        <tbody>
          {#each file.sail_sets as { name, max_wind_kn, racing_max_wind_kn } (name)}
            <tr>
              <th scope="row" class="text">{name}</th>
              <td>{max_wind_kn} kn</td>
              <td>{racing_max_wind_kn ?? max_wind_kn} kn</td>
            </tr>
          {/each}
        </tbody>
      </table>
      <p class="small">
        Each change of sails costs the route {table.sail_change_cost_s} seconds. That is a guess.
      </p>
      {#if file.sail_sets_why}<p class="small">{file.sail_sets_why}</p>{/if}
      {#if boat.hasFixedKeel}
        <p class="small">
          We use the same limits for racing and for cruising. A small crew that reefs sooner is
          slower than the table in that wind.
        </p>
        <ul class="small list">
          {#each file.sail_sets as { name, why } (name)}<li><b>{name}:</b> {why}</li>{/each}
        </ul>
      {/if}

      <h2>Specs</h2>
      <table aria-label="Specs">
        <thead>
          <tr>
            <th scope="col" class="text">What</th>
            <th scope="col">Value</th>
            <th scope="col" class="text">Why this one, and all sources</th>
          </tr>
        </thead>
        <tbody>
          {#each Object.entries(file.specs) as [key, { unit, chosen, why, values }] (key)}
            <tr>
              <th scope="row" class="text wrap">{nameSpec(key, boat.hasFixedKeel)}</th>
              <td>{formatSpec(chosen, unit)}</td>
              <td class="text wrap">
                {why}
                {#each values as { value, source }, i (i)}
                  <span class="source">{formatSpec(value, unit)}: {@render sourceOf(source)}</span>
                {/each}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </section>
  {:catch error}
    <p class="notice" role="alert">{error instanceof Error ? error.message : error}</p>
  {/await}
</main>
