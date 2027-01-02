<script lang="ts">
  import { describeCheck } from '../measured/modelCheck';
  import { describeBrokenLimit } from '../planning/routes';
  import {
    DRAFT_UNKNOWN,
    NO_LIMITS_KEPT,
    NOT_BACK_IN_TIME,
    OUTDATED,
    WARNINGS_CAN_COME,
    describeFirst,
    listDangers,
    listNotices,
    listReasons,
  } from './alerts';
  import type { Answer } from './answer.svelte';
  import { answerLines } from './answerLines';
  import { describeBoatSpeeds, describeDoubt, describeExample, describeRuns } from './answerTexts';
  import CourseLog from './CourseLog.svelte';
  import Credits from './Credits.svelte';
  import {
    DEPTH_BOX,
    describeBoard,
    describeDepth,
    describeHull,
    describeLegs,
    lacksDepth,
  } from './depthTexts';
  import Departures from './Departures.svelte';
  import HowSure from './HowSure.svelte';
  import PartStatus from './PartStatus.svelte';
  import { makeRouteFile } from './routeFile';
  import { describeHabits } from './rawWind';
  import RoutesTable from './RoutesTable.svelte';
  import { saveFile } from './saveFile';
  import type { Session } from './session.svelte';
  import Warnings from './Warnings.svelte';
  import { describeWaiting } from './warningTexts';

  const { session, answer }: { session: Session; answer: Answer } = $props();
  const { basis } = $derived(answer);
  const { route, area, departures, plan, boat } = $derived(basis);
  const { mode, leastDepth } = $derived(plan.question);

  const startZone = $derived(session.startZoneOf(answer));
  const lines = $derived(
    answerLines(basis, {
      changes: answer.changes,
      timeUnixS: answer.timeUnixS,
      startZone,
      finishZone: session.finishZoneOf(answer),
      wind: answer.wind.value,
      near: (place) => session.near(place),
      heading: (...args) => session.heading(...args),
    }),
  );
  const comparison = $derived(answer.comparison.value);
  const checks = $derived(answer.modelChecks.value);
  const reasons = $derived(listReasons(answer, startZone));
  const title = $derived(basis.to ? `${basis.from.label} to ${basis.to.label}` : basis.from.label);

  const waiting = $derived(answer.warnings && describeWaiting(answer.warnings));
  const dangers = $derived(listDangers(answer, startZone));
  const notices = $derived(listNotices(answer, startZone));
  const depth = $derived(
    describeDepth(answer.depth.state, {
      leastDepth,
      lengthNm: route?.summary.sailedNm ?? null,
      zone: startZone,
    }),
  );
  const isDepthFirst = $derived(lacksDepth(depth, leastDepth));
  const drafts = $derived(answer.drafts.value);
  const board = $derived(drafts && describeBoard(drafts, leastDepth));
  const doubt = $derived(route && describeDoubt(route, comparison?.others ?? []));

  /** About the file that was saved last, and the answer that it was for. */
  let saved = $state.raw<{ answer: Answer; notice: string } | null>(null);

  async function saveRoute() {
    if (!route) return;
    const { gpx, notice } = await makeRouteFile(title, route, answer.changes, plan.question);
    saveFile('route.gpx', 'application/gpx+xml', gpx);
    saved = { answer, notice };
  }
</script>

<h2 class="skip">{title}</h2>
{#if answer.exampleOfUnixS !== null}
  <p class="notice">
    <b>{describeExample(answer.exampleOfUnixS, startZone)}</b> Press Route for a forecast of today.
  </p>
{/if}
{#if basis.newRun}
  <p class="notice" role="status">{basis.newRun}</p>
{/if}
{#if session.isOutdated}
  <p class="notice" role="status">
    {OUTDATED}
    {session.progress ? '' : 'Press Route for a new one.'}
  </p>
{/if}
{#if basis.isFirst}
  <p class="notice" role="status">
    <b>First answer.</b>
    {describeFirst(session.progress !== null)}
  </p>
{/if}
{#if dangers.length > 0}
  <div class="notice" role="alert">
    {#each dangers as danger (danger)}<p><b>{danger}</b></p>{/each}
  </div>
{/if}
{#each [basis.from, basis.to] as place, i (i)}
  {#if place?.warning}<p class="notice"><b>{place.warning}</b></p>{/if}
{/each}
{#if waiting}
  <p class="notice">
    <b>{WARNINGS_CAN_COME}</b>
    {waiting}
  </p>
{/if}
{#if route && route.brokenLimits.length > 0}
  <div class="notice" role="alert">
    <b>{NO_LIMITS_KEPT}</b>
    {#each route.brokenLimits as broken (broken.limit)}
      <p>{describeBrokenLimit(broken, startZone, session.settings.heightUnit)}</p>
    {/each}
  </div>
{/if}
{#if basis.spareS !== null && basis.spareS < 0}
  <p class="notice" role="alert">
    <b>{NOT_BACK_IN_TIME}</b> Choose a place nearer by, or leave sooner.
  </p>
{/if}

<dl class="answer" id="answer">
  {#each lines as { term, value, detail } (term)}
    <dt>{term}</dt>
    <dd>{value} <span>{detail}</span></dd>
  {/each}
</dl>

{#if isDepthFirst}{@render depthBox()}{/if}
{#if drafts && 'hullM' in drafts && board}
  <p class="notice"><b>{board.title}</b> {board.details} {describeHull(drafts)}</p>
{:else if answer.drafts.state.kind === 'failed'}
  <p class="notice"><b>{DRAFT_UNKNOWN}</b> {answer.drafts.state.problem}</p>
{/if}
{#if doubt}<p class="notice"><b>{doubt.title} {doubt.details}</b></p>{/if}
{#if route}<RoutesTable {session} {answer} best={route} />{/if}
<PartStatus state={answer.comparison.state} name="Other routes" />
{#if area}
  <p class="small">
    The line on the chart is as far as the boat gets and is back in time, if the forecast is right.
    Turn back earlier than that. Fill in To for a route out to a place and back.
  </p>
{/if}
{#if reasons.length > 0}
  <ul class="why" aria-label="Why this route">
    {#each reasons as reason (reason)}<li>{reason}</li>{/each}
  </ul>
{/if}
<p class="small">
  Wind and waves: {describeRuns((route ?? area)?.runs ?? [])}.
  {#each comparison?.others ?? [] as { name, runs } (name)}
    {#if name !== 'Straight'}{name}: {describeRuns(runs)}.{/if}
  {/each}
  {describeBoatSpeeds(boat, mode)}
</p>
{#if notices.length > 0}
  <ul class="notice" aria-label="Notices">
    {#each notices as notice (notice)}<li>{notice}</li>{/each}
  </ul>
{/if}
{#if departures}<Departures {session} {answer} table={departures} />{/if}
<Warnings {session} {answer} />
<CourseLog {session} {answer} />
{#if route}
  <p class="small">
    <button type="button" onclick={saveRoute}>Save the route as GPX</button>
    {describeLegs(answer.depth.state, { leastDepth, lengthNm: route.summary.sailedNm })}
  </p>
  <p class="small" role="status">
    {#if saved?.answer === answer && saved.notice}<b>{saved.notice}</b>{/if}
  </p>
{/if}
{#if !isDepthFirst}{@render depthBox()}{/if}
{#snippet depthBox()}
  <p class="notice" id={DEPTH_BOX}>
    <b>{depth.title}</b>
    {depth.details.join(' ')}
    {#if depth.bridges}<b>{depth.bridges.title}</b> {depth.bridges.details}{/if}
  </p>
{/snippet}

{#if answer.exampleOfUnixS === null}
  {#if route}<HowSure {session} {answer} />{/if}
  <h3>Forecast against buoys, last hours</h3>
  <PartStatus state={answer.modelChecks.state} name="Buoys" />
  {#if checks}
    <ul class="small list">
      {#each checks.checks as check (check.model)}<li>{describeCheck(check)}</li>{/each}
      {#each checks.notices as notice (notice)}<li>{notice}</li>{/each}
      {#if describeHabits(basis).length > 0}
        <li>
          This checks the wind of HRRR as it comes. Your route uses it with our correction, see the
          notices above.
        </li>
      {/if}
    </ul>
  {:else if area}
    <p class="small">Only compared for a route, not for an area.</p>
  {/if}
{/if}
<Credits />
