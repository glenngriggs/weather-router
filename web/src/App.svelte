<script lang="ts">
  import '@fontsource/b612/400.css';
  import '@fontsource/b612/700.css';
  import { onMount, tick } from 'svelte';
  import AboutPage from './page/AboutPage.svelte';
  import AboveChart from './page/AboveChart.svelte';
  import BoatPage from './page/BoatPage.svelte';
  import { loadExample } from './page/example';
  import Logbook from './page/Logbook.svelte';
  import RouteChart from './page/RouteChart.svelte';
  import RunStatus from './page/RunStatus.svelte';
  import { Session } from './page/session.svelte';
  import { saveSettings, takeOwnLimits } from './page/settings';
  import SettingsPanel from './page/SettingsPanel.svelte';
  import './page/styles.css';
  import Timeline from './page/Timeline.svelte';
  import TopRow from './page/TopRow.svelte';
  import { whileVisible } from './page/whileVisible';

  const session = new Session();
  let page = $state(window.location.hash);
  let logbook = $state<HTMLElement>();

  // Before the chart reads its colors from the page.
  $effect.pre(() => {
    document.documentElement.dataset.colors = session.settings.colors;
  });
  $effect(() => {
    saveSettings($state.snapshot(session.settings));
  });
  $effect(() => {
    session.leaveExample();
  });

  onMount(() => {
    void session.loadNames();
    void loadExample().then((example) => {
      session.showExample(example);
    });
    const stops = [
      session.planner.watchForNewRuns((run) => void session.useNewRun(run)),
      whileVisible((isReturn) => {
        session.refreshWarnings(isReturn);
      }),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  });

  async function changePage() {
    page = window.location.hash;
    await tick();
    // A screen reader goes on where the new page starts.
    document.getElementById('main')?.focus();
  }

  /** To a box of the logbook, or to its start. */
  function goToLogbook(box?: string) {
    logbook?.focus({ preventScroll: true });
    const target = box === undefined ? null : document.getElementById(box);
    (target ?? logbook)?.scrollIntoView();
  }
</script>

<svelte:window
  onhashchange={changePage}
  onstorage={(event: StorageEvent) => {
    takeOwnLimits(session.settings, event);
  }}
/>

{#if page === '#boat'}
  <BoatPage {session} />
{:else if page === '#about'}
  <AboutPage />
{:else}
  <TopRow {session} />
  <main class="chart-page" id="main" tabindex="-1">
    <h1 class="skip">Weather router for sailboats</h1>
    <button
      type="button"
      class="skip"
      onclick={() => {
        goToLogbook();
      }}
    >
      Skip the chart
    </button>
    <div class="status">
      <RunStatus {session} />
      {#if session.shown}
        <AboveChart {session} answer={session.shown} onopen={goToLogbook} />
      {/if}
    </div>
    <div class="left">
      <RouteChart {session} />
      {#if session.shown}<Timeline {session} answer={session.shown} />{/if}
    </div>
    <!-- It scrolls, so it needs the focus for the keyboard. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <section class="logbook" aria-label="Logbook" tabindex="0" bind:this={logbook}>
      {#if session.shown}<Logbook {session} answer={session.shown} />{/if}
    </section>
  </main>
  <SettingsPanel {session} />
{/if}
