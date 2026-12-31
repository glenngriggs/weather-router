<script lang="ts">
  import type { SpeedTable } from './laylines';
  import { describeSpeed, fastestKn, onPolar, polarCurve } from './polar';

  const { table, name }: { table: SpeedTable; name: string } = $props();

  const WINDS_KN = [6, 10, 16, 25];
  const DASHES = ['2 4', '6 4', '14 4', ''];
  const ANGLES_DEG = [50, 60, 75, 90, 105, 120, 135, 150, 165, 180];
  const RADIUS_PX = 440;
  const LEFT_PX = 12;
  const EDGE_PX = 40;
  const KN_PER_RING = 5;
  /** No boat sails close enough to the wind to need the rest. */
  const TOP_SHARE = 0.75;

  /** The table below the drawing goes on up to a gale, where some boats have no sails to set. */
  const tableWindsKn = $derived([
    ...WINDS_KN,
    ...table.speeds.map(({ wind_kn }) => wind_kn).filter((wind) => wind > Math.max(...WINDS_KN)),
  ]);
  const topKn = $derived(fastestKn(table, WINDS_KN));
  const pxPerKn = $derived(RADIUS_PX / topKn);
  const rings = $derived(
    Array.from({ length: Math.floor(topKn / KN_PER_RING) }, (_, i) => (i + 1) * KN_PER_RING),
  );
</script>

<h2>Boat speed by wind angle</h2>
<svg
  class="polar"
  viewBox="{-LEFT_PX} {-RADIUS_PX * TOP_SHARE} {RADIUS_PX + LEFT_PX + EDGE_PX} {RADIUS_PX *
    (1 + TOP_SHARE) +
    EDGE_PX}"
  role="img"
  aria-label="Speed curves of the {name}. The table below has the same numbers."
>
  {#each rings as knots (knots)}
    {const px = $derived(knots * pxPerKn)}
    <path d="M0,{-px}A{px},{px} 0 0 1 0,{px}" />
    <text x={px - 4} y="-4" text-anchor="end">{knots} kn</text>
  {/each}
  {#each ANGLES_DEG as angle (angle)}
    {const [x, y] = $derived(onPolar(angle, RADIUS_PX))}
    {const [labelX, labelY] = $derived(onPolar(angle, RADIUS_PX + EDGE_PX / 2))}
    <path d="M0,0L{x},{y}" />
    <text x={labelX} y={labelY + 5} text-anchor="middle">{angle}</text>
  {/each}
  {#each WINDS_KN as wind, i (wind)}
    <path class="curve" stroke-dasharray={DASHES[i]} d={polarCurve(table, wind, pxPerKn)} />
  {/each}
</svg>
<ul class="fields small" aria-label="Wind speed of each line">
  {#each WINDS_KN as wind, i (wind)}
    <li>
      <svg class="polar sample" width="48" height="10" aria-hidden="true">
        <path class="curve" stroke-dasharray={DASHES[i]} d="M0,5H48" />
      </svg>
      {wind} kn
    </li>
  {/each}
</ul>
<table aria-label="Boat speed in knots">
  <thead>
    <tr>
      <th scope="col" class="text">Wind angle</th>
      {#each tableWindsKn as wind (wind)}<th scope="col">{wind} kn</th>{/each}
    </tr>
  </thead>
  <tbody>
    {#each ANGLES_DEG as angle (angle)}
      <tr>
        <th scope="row" class="text">{angle}</th>
        {#each tableWindsKn as wind (wind)}<td class="wrap">
            {describeSpeed(table, wind, angle)}
          </td>{/each}
      </tr>
    {/each}
  </tbody>
</table>
