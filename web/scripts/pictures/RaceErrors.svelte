<script lang="ts">
  import checks from '../../../boats/race-checks.json';
  import firstName from '../../../boats/specs/first-36.7.json';
  import jName from '../../../boats/specs/j-109.json';
  import { BOATS } from '../../src/page/boats';

  const WIDTH = 820;
  const LEFT = 176;
  const TOP = 36;
  const ROW = 84;
  const BOTTOM = 52;
  const DOT = 3.5;
  /** Races within 2 percent of each other stand on top of each other. */
  const BIN = 0.02;
  const [LEAST, MOST] = [0.5, 2.1];
  const TICKS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const BAR = 0.1;

  const names = new Map([
    ...BOATS.map(({ id, name }) => [id, name] as const),
    ['first-36.7', firstName.name] as const,
    ['j-109', jName.name] as const,
  ]);
  const rows = Object.entries(checks)
    .filter(([, { error }]) => error !== null)
    .map(([id, { races }]) => {
      const times = races.map((race) => race.real_over_table_time).sort((a, b) => a - b);
      const half = Math.floor(times.length / 2);
      const middle = ((times[half] ?? 1) + (times[times.length - 1 - half] ?? 1)) / 2;
      const inBin: Record<number, number> = {};
      const dots = times.map((time) => {
        const bin = Math.round(time / BIN);
        inBin[bin] = (inBin[bin] ?? 0) + 1;
        return { x: xOf(bin * BIN), level: inBin[bin] };
      });
      return { name: names.get(id) ?? id, count: times.length, middle, dots };
    });
  const height = TOP + rows.length * ROW + BOTTOM;

  function xOf(ratio: number): number {
    return LEFT + ((ratio - LEAST) / (MOST - LEAST)) * (WIDTH - LEFT - 16);
  }
</script>

<svg id="races" width={WIDTH} {height} font-size="14">
  <rect width="100%" height="100%" fill="var(--paper)" />
  <circle cx={LEFT + 4} cy="17" r="4" />
  <text x={LEFT + 16} y="22">a race</text>
  <line x1={LEFT + 90} x2={LEFT + 90} y1="8" y2="26" class="middle" />
  <text x={LEFT + 100} y="22">the middle race</text>
  <rect x={LEFT + 244} y="8" width="18" height="18" fill="var(--wind-15)" />
  <text x={LEFT + 270} y="22">within 10 percent of it</text>
  {#each TICKS as tick (tick)}
    <line x1={xOf(tick)} x2={xOf(tick)} y1={TOP} y2={height - BOTTOM} class="tick" />
    <text x={xOf(tick)} y={height - BOTTOM + 18} text-anchor="middle">{tick}</text>
  {/each}
  <text x={xOf((LEAST + MOST) / 2)} y={height - 10} text-anchor="middle">
    Real time divided by the time from the table
  </text>
  {#each rows as { name, count, middle, dots }, row (name)}
    {const base = TOP + (row + 1) * ROW}
    {const [from, to] = [xOf(middle / (1 + BAR)), xOf(middle / (1 - BAR))]}
    <rect x={from} y={base - ROW + 8} width={to - from} height={ROW - 8} fill="var(--wind-15)" />
    <line x1={xOf(middle)} x2={xOf(middle)} y1={base - ROW + 8} y2={base} class="middle" />
    {#each dots as { x, level }, i (i)}
      <circle cx={x} cy={base - (level - 0.5) * 2 * DOT - 1} r={DOT - 0.5} />
    {/each}
    <line x1={LEFT} x2={WIDTH - 16} y1={base} y2={base} class="base" />
    <text x="16" y={base - 30} font-weight="700">{name}</text>
    <text x="16" y={base - 10}>{count} races</text>
  {/each}
</svg>

<style>
  svg {
    display: block;
    fill: var(--ink);
  }

  .tick {
    stroke: var(--line);
    stroke-dasharray: 1 5;
  }

  .base {
    stroke: var(--ink);
  }

  .middle {
    stroke: var(--route);
    stroke-width: 2;
  }
</style>
