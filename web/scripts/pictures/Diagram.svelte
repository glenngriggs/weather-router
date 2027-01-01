<script lang="ts">
  const SOURCES = [
    ['Wind', 'HRRR, RRFS and ECMWF'],
    ['Waves and current', 'ECMWF, NOAA, Copernicus'],
    ['Boat speeds', 'from published specs'],
    ['Coast', 'from OpenStreetMap'],
    ['Warnings and storms', 'US weather service'],
  ] as const;
  const STEPS = [
    ['Search', 'lines of equal time,', 'rough first, then fine'],
    ['Check', 'a simulator sails the', 'route minute by minute'],
    ['Route', 'time, track, worst wind', 'and the warnings on it'],
  ] as const;
  const [WIDTH, HEIGHT] = [860, 322];
  const ROW = 62;
  const STEP = 190;
</script>

<svg id="diagram" width={WIDTH} height={HEIGHT} font-size="14">
  <defs>
    <marker
      id="tip"
      viewBox="0 0 8 8"
      refX="8"
      refY="4"
      markerWidth="9"
      markerHeight="9"
      orient="auto"
    >
      <path d="M0,0L8,4L0,8z" fill="var(--ink)" />
    </marker>
  </defs>
  <rect width="100%" height="100%" fill="var(--paper)" />
  {#each SOURCES as [name, detail], i (name)}
    {const y = 12 + i * ROW}
    <rect x="12" {y} width="204" height="50" class="source" />
    <text x="24" y={y + 21} font-weight="700">{name}</text>
    <text x="24" y={y + 40}>{detail}</text>
    <path d="M216,{y + 25}H236" class="line" />
  {/each}
  <path d="M236,{12 + 25}V{12 + 4 * ROW + 25}" class="line" />
  <path d="M236,161H262" class="line" marker-end="url(#tip)" />
  <rect x="264" y="82" width="584" height="138" class="browser" />
  <text x="276" y="105">In your browser, with no server behind it</text>
  {#each STEPS as [name, ...details], i (name)}
    {const x = 276 + i * STEP}
    <rect
      {x}
      y="118"
      width="176"
      height="86"
      class={{ step: true, last: i === STEPS.length - 1 }}
    />
    <text x={x + 10} y="140" font-weight="700">{name}</text>
    {#each details as detail, j (detail)}<text x={x + 10} y={164 + j * 20} font-size="13">
        {detail}
      </text>{/each}
    {#if i > 0}<path d="M{x - 14},161H{x - 1}" class="line" marker-end="url(#tip)" />{/if}
  {/each}
</svg>

<style>
  svg {
    display: block;
    fill: var(--ink);
  }

  .line {
    fill: none;
    stroke: var(--ink);
  }

  .source {
    fill: var(--land);
    stroke: var(--line);
  }

  .browser {
    fill: var(--water);
    stroke: var(--line);
  }

  .step {
    fill: var(--paper);
    stroke: var(--ink);
  }

  .last {
    stroke: var(--route);
    stroke-width: 2.5;
  }
</style>
