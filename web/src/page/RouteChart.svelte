<script lang="ts">
  import type { Map } from 'maplibre-gl';
  import Chart from '../chart/Chart.svelte';
  import ChartMarker from '../chart/ChartMarker.svelte';
  import ChartPopup from '../chart/ChartPopup.svelte';
  import ShyLabel from '../chart/ShyLabel.svelte';
  import { WIND_STEPS_KN } from '../chart/shading';
  import { formatDayTimeZone } from '../format/times';
  import { formatWind } from '../format/units';
  import { formatPosition } from '../places/coordinates';
  import type { Position } from '../position';
  import type { TrackPoint } from '../engine/engine';
  import { describeExample } from './answerTexts';
  import BoatIcon from './BoatIcon.svelte';
  import type { LatLonBox } from '../weather/cropping';
  import { readCorners, type PlaceField } from './form';
  import { placeAt } from './places';
  import PointInfo from './PointInfo.svelte';
  import { settle, type Session } from './session.svelte';
  import { nearestTrackPoint, pointAt, strongestWind } from './trackPoints';
  import { foundIn } from '../warnings/checked';
  import { joinWarnings, marineIn } from './warningTexts';

  const { session }: { session: Session } = $props();
  const { form, settings, shown } = $derived(session);
  const { layers } = $derived(settings);

  /** The place that was clicked. */
  let picked = $state.raw<Position | null>(null);
  /** The point of the route under the pointer or with the focus. */
  let inspected = $state.raw<{ point: TrackPoint; title?: string } | null>(null);

  const track = $derived(shown?.track ?? []);
  const zone = $derived(shown ? session.startZoneOf(shown) : 'UTC');
  const others = $derived([
    ...(shown?.comparison.value?.others ?? []).map(({ route }, i) => ({
      track: route?.track ?? [],
      isDashed: i === 0,
    })),
    ...(shown?.ensemble.value?.choices ?? []).map((choice) => ({
      track: choice.track,
      isDashed: false,
    })),
  ]);
  const warnings = $derived(layers.warnings ? (shown?.warnings ?? null) : null);
  const storms = $derived(warnings ? foundIn(warnings.storms) : []);
  const drawnAreas = $derived(
    form.mode === 'race'
      ? form.areas.flatMap(({ text }) => {
          try {
            return [readCorners(text)];
          } catch {
            // Someone is still typing it. Route says what is wrong with it.
            return [];
          }
        })
      : [],
  );
  const reach = $derived.by(() => {
    if (shown?.basis.area) return [shown.basis.area];
    return layers.spareArea ? (shown?.spareArea.value ?? []) : [];
  });
  const boat = $derived(shown && track.length > 0 ? pointAt(track, shown.timeUnixS) : null);
  const worst = $derived(track.length > 0 ? strongestWind(track) : null);
  /** Towards the middle of the route, so that the edge of the chart does not cut the words. */
  const isWorstInWest = $derived(
    track.filter(({ lonDeg }) => lonDeg > (worst?.lonDeg ?? 0)).length > track.length / 2,
  );
  /** In the view of the example, so that no name of a town in Florida is cut off. */
  const CORNER_OF_EXAMPLE = { latDeg: 27.05, lonDeg: -80.65 };
  const places = $derived(shown?.basis.area?.cells ?? track);
  const isExample = $derived(shown !== null && shown.exampleOfUnixS !== null);
  // For a route this has to stay the same list, or the chart would move back to it by itself.
  const view = $derived(isExample ? [...places, CORNER_OF_EXAMPLE] : places);
  /** What the chart shows. */
  let seen = $state.raw<LatLonBox | null>(null);
  $effect(() => {
    if (shown?.wind.value && seen && layers.windShading) void shown.loadWindFor(seen);
  });
  const ends = $derived(
    [form.from.place, form.to.place].filter((place) => place !== null) as Position[],
  );

  $effect(() => {
    if (layers.spareArea && shown?.exampleOfUnixS === null)
      void shown.findSpareArea(session.planner);
  });

  function put(field: PlaceField, place: Position) {
    picked = null;
    // The field says what is wrong with the place.
    settle(field, settings.leastDepth, placeAt(place)).then(
      () => {
        session.followZone();
      },
      () => undefined,
    );
  }

  function addCorner(place: Position) {
    const area = form.areas.at(-1);
    if (!area) return;
    area.text = [area.text.trim().replace(/;$/, ''), formatPosition(place)]
      .filter(Boolean)
      .join('; ');
    picked = null;
  }
</script>

{#snippet end(map: Map, field: PlaceField, name: string)}
  {#if field.place}
    <ChartMarker
      {map}
      place={field.place}
      ondrag={(place: Position) => {
        put(field, place);
      }}
    >
      <span class="end" title="{name}. Drag to move."></span>
    </ChartMarker>
  {/if}
{/snippet}

<section class="chart" aria-label="Chart">
  <Chart
    colors={settings.colors}
    {view}
    mustShow={ends}
    best={track}
    others={layers.otherRoutes ? others : []}
    laylines={shown?.laylines ?? []}
    closedAreas={[...drawnAreas, ...storms.flatMap(({ closedAreas }) => closedAreas)]}
    leastDepth={settings.leastDepth}
    marks={[...ends, ...(shown?.changes ?? [])]}
    {reach}
    wind={shown?.chartWind ?? null}
    unixS={shown?.timeUnixS ?? 0}
    showsBarbs={layers.barbs}
    showsShading={layers.windShading}
    onsee={(box: LatLonBox) => (seen = box)}
    onpick={(place: Position) => {
      picked = place;
      inspected = null;
    }}
    onhover={(place: Position | null) => {
      inspected = place && { point: nearestTrackPoint(track, place) };
    }}
  >
    {#snippet children(map: Map)}
      {#each shown?.changes ?? [] as change (change.timeUnixS)}
        {const point = $derived(pointAt(track, change.timeUnixS))}
        {const show = () => (inspected = { point, title: change.action })}
        <ChartMarker {map} place={change}>
          <button
            type="button"
            class="change"
            aria-label="{formatDayTimeZone(change.timeUnixS, zone)}, {change.action}"
            onfocus={show}
            onpointerenter={show}
            onblur={() => (inspected = null)}
            onpointerleave={() => (inspected = null)}
            onclick={(event) => {
              event.stopPropagation();
            }}
          ></button>
        </ChartMarker>
      {/each}
      {#if worst}
        <ChartMarker {map} place={worst}>
          <ShyLabel {map} place={worst} {boat} isLeftBetter={!isWorstInWest}>
            worst wind {formatWind(worst.windKn)}
          </ShyLabel>
        </ChartMarker>
      {/if}
      {#each storms as { name, track: [now] } (name)}
        {#if now}
          <ChartMarker {map} place={now}>
            <span class="label">{name}, {formatWind(now.windKn)}</span>
          </ChartMarker>
        {/if}
      {/each}
      {#if warnings && track.length > 0}
        {#each joinWarnings(marineIn(warnings)) as one, i (one)}
          <ChartMarker {map} place={pointAt(track, one.boatThere.fromUnixS)}>
            <span class="label below" style:--row={i}>{one.kind}</span>
          </ChartMarker>
        {/each}
      {/if}
      {#if form.mode === 'race'}
        {#each form.marks as mark, i (mark.id)}
          {@render end(map, mark, `Mark ${i + 1}`)}
          {#if mark.place}
            <ChartMarker {map} place={mark.place}>
              <span class="label">{i + 1}{mark.side === 'any' ? '' : ` to ${mark.side}`}</span>
            </ChartMarker>
          {/if}
        {/each}
      {/if}
      {@render end(map, form.from, 'Start')}
      {@render end(map, form.to, 'Finish')}
      {#if boat}
        <ChartMarker {map} place={boat} headingDeg={boat.headingDeg}>
          <BoatIcon id={shown?.basis.boat.id ?? form.boatId} />
        </ChartMarker>
      {/if}
      {#if inspected && shown}
        <ChartPopup {map} place={inspected.point}>
          <PointInfo {session} answer={shown} {...inspected} {zone} />
        </ChartPopup>
      {/if}
      {#if picked}
        {const place = $derived(picked)}
        <ChartPopup {map} {place} onclose={() => (picked = null)}>
          <p>{formatPosition(place)}</p>
          <p class="choices">
            <button
              type="button"
              onclick={() => {
                put(form.from, place);
              }}
            >
              From here
            </button>
            <button
              type="button"
              onclick={() => {
                put(form.to, place);
              }}
            >
              To here
            </button>
            {#if form.mode === 'race'}
              <button
                type="button"
                onclick={() => {
                  session.addMark(place);
                  picked = null;
                }}
              >
                Mark here
              </button>
              {#if form.areas.length > 0}
                <button
                  type="button"
                  onclick={() => {
                    addCorner(place);
                  }}
                >
                  Corner of area {form.areas.length}
                </button>
              {/if}
            {/if}
            <button type="button" onclick={() => (picked = null)}>Close</button>
          </p>
        </ChartPopup>
      {/if}
    {/snippet}
  </Chart>
  {#if shown && shown.exampleOfUnixS !== null}
    <p class="example">
      {describeExample(shown.exampleOfUnixS, zone)}
    </p>
  {/if}
  {#if layers.windShading}
    <ul class="legend" aria-label="Wind shading">
      <li style:--step="var(--wind-unknown)">no wind data</li>
      <li>under {WIND_STEPS_KN[0]}</li>
      {#each WIND_STEPS_KN as knots, i (knots)}
        <li style:--step="var(--wind-{knots})">
          {knots}{i === WIND_STEPS_KN.length - 1 ? ' kn and up' : ''}
        </li>
      {/each}
    </ul>
  {/if}
</section>
