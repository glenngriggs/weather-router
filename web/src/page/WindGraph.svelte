<script lang="ts">
  import { formatDayTimeZone } from '../format/times';
  import { formatWind } from '../format/units';
  import type { Answer } from './answer.svelte';
  import { shareOfSlider } from './timeScale';
  import { knowsAllGusts, strongestWind } from './trackPoints';
  import { drawWindGraph } from './windGraph';

  interface Props {
    answer: Answer;
    /** Of the part that the slider runs over. */
    widthPx: number;
    zone: string;
    /** The steps have their legend on the chart. */
    showsSteps: boolean;
  }
  const { answer, widthPx, zone, showsSteps }: Props = $props();

  const LABEL_ROOM_PX = 16;
  /** Half of "21 kn". */
  const LABEL_PX = 22;
  let heightPx = $state(50);

  const graph = $derived(
    drawWindGraph(answer.track, (unixS) => shareOfSlider(answer.span, unixS), {
      widthPx,
      heightPx,
      roomPx: LABEL_ROOM_PX,
    }),
  );
  const nowX = $derived(shareOfSlider(answer.span, answer.timeUnixS) * widthPx);
  const labelX = $derived(Math.min(Math.max(graph.highest.x, LABEL_PX), widthPx - LABEL_PX));

  const highest = $derived(strongestWind(answer.track));
  const gusts = $derived(answer.track.flatMap(({ gustKn }) => gustKn ?? []));
  const sentence = $derived(
    [
      `The highest wind on the route is ${formatWind(highest.windKn)}, ${formatDayTimeZone(highest.timeUnixS, zone)}`,
      ...(gusts.length > 0
        ? [
            `the highest ${knowsAllGusts(answer.track) ? '' : 'known '}gust ${formatWind(Math.max(...gusts))}`,
          ]
        : []),
    ].join(', '),
  );
</script>

<p class="skip">{sentence}.</p>
<div class="wind-graph" aria-hidden="true" bind:clientHeight={heightPx}>
  <svg width={widthPx} height={heightPx}>
    {#if showsSteps}
      {#each graph.steps as { knots, path }, i (i)}
        <path class="step" d={path} style:--step="var(--wind-{knots})" />
      {/each}
    {/if}
    {#each graph.grid as { knots, y } (knots)}
      <line class="level" x2={widthPx} y1={y} y2={y} />
      <text x="-3" {y} dy="5" text-anchor="end">{knots}</text>
    {/each}
    <path class="gusts" d={graph.gusts} />
    <path class="wind" d={graph.wind} />
    <line class="now" x1={nowX} x2={nowX} y2={heightPx} />
    <circle cx={graph.highest.x} cy={graph.highest.y} r="2" />
    <text class="highest" x={labelX} y={graph.highest.y - 5} text-anchor="middle">
      {formatWind(graph.highest.knots)}
    </text>
  </svg>
</div>
