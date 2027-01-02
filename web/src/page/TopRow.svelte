<script lang="ts">
  import { formatZone, unixTimeOf } from '../format/times';
  import BoatIcon from './BoatIcon.svelte';
  import { BOATS, shortLabel } from './boats';
  import CourseRow from './CourseRow.svelte';
  import LimitsLine from './LimitsLine.svelte';
  import PlaceField from './PlaceField.svelte';
  import { describeMark } from './form';
  import { describeMoves } from './places';
  import type { Session } from './session.svelte';
  import TimeField from './TimeField.svelte';

  const { session }: { session: Session } = $props();
  const { form, settings } = $derived(session);

  const zoneName = $derived(
    formatZone(unixTimeOf(form.leave.day, '12:00', session.zone).unixS, session.zone),
  );

  const marks = $derived(form.mode === 'race' ? form.marks : []);
  /** What was wrong with a place, how far places were moved, and what the boat does at marks. */
  const messages = $derived([
    ...[form.from, form.to, ...marks].flatMap(({ message }) => message ?? []),
    describeMoves([form.from, form.to]),
    ...marks.map((mark, i) => describeMark(mark, i + 1)),
    session.zoneNotice,
  ]);

  const warnings = $derived([form.from, form.to].flatMap(({ place }) => place?.warning ?? []));

  function submit(event: SubmitEvent) {
    event.preventDefault();
    void session.route();
  }
</script>

<form class="request" aria-label="Trip" onsubmit={submit}>
  <div class="fields">
    <PlaceField
      field={form.from}
      label="From"
      leastDepth={settings.leastDepth}
      onsettled={() => {
        session.followZone();
      }}
    />
    <PlaceField
      field={form.to}
      label="To"
      leastDepth={settings.leastDepth}
      placeholder={form.mode === 'daySail' ? 'can be empty' : ''}
    />
    <label class="boat-field">
      <span class="boat-word">Boat</span>
      <BoatIcon id={form.boatId} />
      <select class="boat" bind:value={form.boatId}>
        {#each BOATS as boat (boat.id)}
          <option value={boat.id}>{shortLabel(boat)}</option>
        {/each}
      </select>
    </label>
    <label>
      Mode
      <select bind:value={form.mode}>
        <option value="race">Race</option>
        <option value="passage">Passage</option>
        <option value="departure">Departure</option>
        <option value="daySail">Day sail</option>
      </select>
    </label>
    {#if form.mode === 'departure'}
      <TimeField time={form.leave} label="First" zone={session.zone} />
      <TimeField time={form.last} label="Last" zone={session.zone} />
      {zoneName}
      <label>
        Every
        <select bind:value={form.everyHours}>
          <option value={1}>hour</option>
          <option value={3}>3 hours</option>
        </select>
      </label>
    {:else}
      <TimeField
        time={form.leave}
        label={form.mode === 'race' ? 'Start' : 'Leave'}
        zone={session.zone}
      />
      {#if form.mode === 'daySail'}
        <label>Back by <input class="clock" bind:value={form.backBy} /></label>
      {/if}
      {zoneName}
    {/if}
    <button class="main">Route</button>
  </div>
  {#if form.mode === 'race' && form.marks.length + form.areas.length > 0}
    <CourseRow {session} />
  {/if}
  <div class="under">
    <div>
      <p role="status">
        {messages.join(' ')}
        {#if warnings.length > 0}<b>{warnings.join(' ')}</b>{/if}
      </p>
      <LimitsLine {session} />
    </div>
    <nav aria-label="More">
      <a href="#boat">Boat</a>
      <button type="button" class="plain" popovertarget="settings">Settings</button>
      <a href="#about">About</a>
    </nav>
  </div>
</form>
