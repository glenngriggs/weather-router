<script lang="ts">
  import { formatDayTimeZone } from '../format/times';
  import { formatSpeed, formatWaves, formatWind } from '../format/units';
  import { zoomToPaper } from '../chart/paper';
  import { windAt } from '../chart/windGrid';
  import type { Answer } from './answer.svelte';
  import { describeWind } from './rawWind';
  import type { Session } from './session.svelte';
  import { ticksOf } from './timeScale';
  import WindGraph from './WindGraph.svelte';
  import { formatWindAngle, pointAt, windAngleDeg } from './trackPoints';

  const { session, answer }: { session: Session; answer: Answer } = $props();
  const { settings } = $derived(session);

  /** What a label such as "Sat 06:40" needs. */
  const LABEL_PX = 56;
  let widthPx = $state(800);
  /** With the room at both sides. */
  let fullWidthPx = $state(840);

  const zone = $derived(session.startZoneOf(answer));
  const ticks = $derived(ticksOf(answer.span, zone, widthPx / LABEL_PX));
  const time = $derived(formatDayTimeZone(answer.timeUnixS, zone));
  const point = $derived(answer.track.length > 0 ? pointAt(answer.track, answer.timeUnixS) : null);
  /** Without a route, the wind at the start. */
  const startWind = $derived(
    answer.wind.value && windAt(answer.wind.value, answer.basis.from, answer.timeUnixS),
  );
  const heading = (deg: number) =>
    session.heading(deg, point ?? answer.basis.from, answer.timeUnixS);

  /** The arrow keys step the time from anywhere on the page where they have no other use. */
  function onkeydown({ key, target }: KeyboardEvent) {
    if (target !== document.body) return;
    if (key === 'ArrowLeft') answer.step = Math.max(0, answer.step - 1);
    if (key === 'ArrowRight') answer.step = Math.min(answer.lastStep, answer.step + 1);
  }
</script>

<svelte:window {onkeydown} />

<section
  class="timeline"
  aria-label="Time"
  bind:clientWidth={fullWidthPx}
  style:--print-width="{widthPx}px"
  style:--print-zoom={zoomToPaper(fullWidthPx)}
>
  <ol class="scale" aria-hidden="true" bind:clientWidth={widthPx}>
    {#each ticks as { share, text, isDay } (share)}
      <li class={{ day: isDay }} style:left="{share * 100}%">{text}</li>
    {/each}
  </ol>
  {#if answer.track.length > 1}
    <WindGraph {answer} {widthPx} {zone} showsSteps={settings.layers.windShading} />
  {/if}
  <input
    type="range"
    min="0"
    max={answer.lastStep}
    bind:value={answer.step}
    aria-label="Time on the route"
    aria-valuetext={time}
  />
  <p class="readout">
    <b>{time}</b>
    {#if point}
      <span>wind {describeWind(point, answer.basis, heading)}</span>
      <span>gusts {point.gustKn === null ? 'not known' : formatWind(point.gustKn)}</span>
      <span>wind angle (TWA) {formatWindAngle(windAngleDeg(point))}</span>
      <span>boat {formatSpeed(point.speedKn)}{point.isMotoring ? ' under engine' : ''}</span>
      {#if point.sails && !point.isMotoring}<span>sails {point.sails}</span>{/if}
      <span>heading {heading(point.headingDeg)}</span>
      <span>
        waves {point.waves ? formatWaves(point.waves.heightM, settings.heightUnit) : 'not known'}
      </span>
      <span>
        {#if point.current}
          current {formatSpeed(point.current.speedKn)} to {heading(point.current.toDeg)}
        {:else}
          current not known
        {/if}
      </span>
    {:else if startWind}
      <span>
        wind at the start {formatWind(startWind.speedKn)} from {heading(startWind.fromDeg)}
      </span>
    {/if}
  </p>
</section>
