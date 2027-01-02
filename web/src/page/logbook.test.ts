import { render } from 'svelte/server';
import { expect, test, vi } from 'vitest';
import appSource from '../App.svelte?raw';
import type { DepthReport } from '../depth/checkDepths';
import type { LeastDepth } from '../land/landFolder';
import type { Dangers, RouteAnswer } from '../planning/plan';
import type { RouteWarnings } from '../warnings/routeWarnings';
import { lookedUp } from '../warnings/testFiles/lookedUp';
import AboveChart from './AboveChart.svelte';
import { listAlarms } from './alerts';
import { Answer, type Basis } from './answer.svelte';
import { boatOf, type Drafts } from './boats';
import Logbook from './Logbook.svelte';
import logbookSource from './Logbook.svelte?raw';
import type { PartState } from './part.svelte';
import { Session, fieldOf } from './session.svelte';
import { sailLegs } from './testTrack';
import TopRow from './TopRow.svelte';

const track = sailLegs([{ headingDeg: 90, minutes: 60 }]);
const place = { label: 'Here', latDeg: 0, lonDeg: 0, zone: 'UTC' };
const course = { start: place, marks: [], finish: place };
const route = {
  track,
  departureUnixS: 0,
  finishUnixS: 3600,
  markPoints: [],
  windFiles: [],
  runs: [],
  brokenLimits: [],
  uncheckedLimits: [],
  touches: [{ latDeg: 0, lonDeg: 0 }],
  wrongSideMarks: [],
  withoutSails: null,
  notices: ['HRRR could not be loaded.'],
  summary: {
    strongestGustKn: null,
    sailedNm: 9,
    strongestWindKn: 12,
    upwindShare: 0,
    motoringHours: 0,
  },
} as unknown as RouteAnswer;

function newAnswer(more: Partial<Basis> = {}): Answer {
  const plan = {
    question: { mode: 'passage', course, closedAreas: [], leastDepth: 'off' },
    daySail: null,
    drawnAreas: [],
    notices: [],
    stormNotices: [],
  };
  const basis = {
    from: place,
    to: place,
    boat: boatOf('f-27'),
    plan,
    newRun: null,
    chosenDepartureUnixS: null,
    route,
    departures: null,
    area: null,
    spareS: null,
    ...more,
  };
  const answer = new Answer(basis as unknown as Basis);
  const none = lookedUp<never>([]);
  const storms = lookedUp([], [{ reason: 'The storm map did not answer.' }]);
  answer.warnings = { marine: none, offshore: none, storms, thunderstorms: none };
  return answer;
}

function show(answer = newAnswer(), session = new Session()): string {
  return render(Logbook, { props: { session, answer } }).body;
}

test('puts dangers in an alert, and shows what was not checked and what is missing', () => {
  const page = show();
  const part = (pattern: RegExp) => pattern.exec(page)?.[0];
  expect(part(/role="alert".*?<\/div>/s)).toContain('The route touches land');
  expect(part(/<h4>Not checked<\/h4>.*?<\/ul>/s)).toContain('The storm map did not answer.');
  expect(part(/aria-label="Notices".*?<\/ul>/s)).toContain('HRRR could not be loaded.');
  expect(page).toContain('No official warning was found in what could be checked.');
  expect(page).toContain('Looked up Thu 00:00 UTC.');
});

test('says in bold that the way out of a harbor is not in the route', () => {
  const warned = (warning: string) => ({ ...place, warning });
  const page = show(newAnswer({ from: warned('Naples moved.'), to: warned('Mystic moved.') }));
  expect(page).toContain('<b>Naples moved.</b>');
  expect(page).toContain('<b>Mystic moved.</b>');
  const top = () => render(TopRow, { props: { session } }).body;
  const session = new Session();
  expect(top()).not.toContain('<b>');
  session.form.to = fieldOf(warned('Mystic moved.'));
  expect(top()).toContain('<b>Mystic moved.</b>');
});

test('does not call an old route free of warnings after a new one failed', () => {
  const session = new Session();
  session.problem = 'The start is inside the area of Milton.';
  const page = show(newAnswer(), session);
  expect(page).not.toContain('No official warning was found');
  expect(page).toContain('These are the warnings for the route shown here');
});

test('says at the top that warnings are still loading, and does not call the route free of them', () => {
  const answer = newAnswer();
  const none = lookedUp<never>([]);
  answer.warnings = { marine: none, offshore: none, storms: null, thunderstorms: none };
  const page = show(answer);
  const top = page.slice(0, page.indexOf('<dl'));
  expect(top).toContain('Still loading: storms.');
  expect(top).toContain('Do not leave on this answer yet.');
  expect(page).not.toContain('No official warning was found');

  answer.warnings = { marine: none, offshore: none, storms: none, thunderstorms: none };
  const done = show(answer);
  expect(done).not.toContain('Still loading');
  expect(done).toContain('No official warning was found for this route.');
});

test('has a box for the doubt between the forecasts', () => {
  const answer = newAnswer();
  const slower = { ...route, finishUnixS: 7200 };
  const others = [{ name: 'ECMWF only', runs: [], route: slower, problem: null }];
  answer.comparison.state = {
    kind: 'done',
    value: { others, reasons: [], isClose: false, notices: [] },
  };
  expect(show(answer)).toMatch(/class="notice"[^>]*><b>The forecasts do not agree\. /);
});

test('says that the times to leave are from before if a new route failed', () => {
  const summary = { strongestWindKn: 12, upwindShare: 0, highestWavesM: null };
  const departure = { ...route, touches: [], summary, averages: {}, problem: null };
  const table = { departures: [departure], best: departure, runs: [], windFiles: [], notices: [] };
  const answer = newAnswer({ departures: table } as unknown as Partial<Basis>);
  const session = new Session();
  expect(show(answer, session)).not.toContain('These times are from before');
  session.problem = 'The start is in the area of Milton.';
  expect(show(answer, session)).toContain('These times are from before');
});

test('says how long each route is under engine, if any is', () => {
  const answer = newAnswer();
  const motored = { ...route, summary: { ...route.summary, motoringHours: 1.5 } };
  const others = [{ name: 'Straight', runs: [], route: motored, problem: null }];
  expect(show(answer)).not.toContain('Under engine');
  answer.comparison.state = {
    kind: 'done',
    value: { others, reasons: [], isClose: false, notices: [] },
  };
  expect(show(answer)).toContain('Under engine: Straight 1h30.');
});

test('says on the route that the board and the rudder may have to come up', async () => {
  const showWith = async (id: string, leastDepth: LeastDepth) => {
    const { plan } = newAnswer().basis;
    const answer = newAnswer({
      boat: boatOf(id),
      plan: { ...plan, question: { ...plan.question, leastDepth } },
    });
    if (leastDepth !== 'off')
      await vi.waitFor(() => {
        expect(answer.drafts.state.kind).toBe('done');
      });
    return show(answer);
  };
  const page = await showWith('f-27', '3ft');
  // Only the first sentence is bold.
  expect(page).toContain(
    '<b>In water shallower than 1.50 m (4.9 ft) the board has to be partly up.</b> The boat then',
  );
  expect(page).toContain('If the rudder has to come up too, the boat steers badly.');
  expect(page).toContain('the rudder about 0.94 m (3.1 ft)');
  expect(await showWith('corsair-37-cr', '6ft')).toContain('shallower than 2.30 m (7.5 ft)');
  for (const depth of ['off', '6ft', '12ft'] as const)
    expect(await showWith('f-27', depth)).not.toContain('partly up');
});

test('has an alarm above the chart and in the logbook if the keel can run aground', async () => {
  const showWith = async (id: string, leastDepth: LeastDepth) => {
    const { plan } = newAnswer().basis;
    const question = { ...plan.question, leastDepth };
    const answer = newAnswer({ boat: boatOf(id), route: safe, plan: { ...plan, question } });
    await vi.waitFor(() => {
      expect(answer.drafts.state.kind).toBe('done');
    });
    return [showAboveChart(answer), show(answer)];
  };
  for (const id of ['j-109', 'first-36.7']) {
    for (const page of await showWith(id, '6ft')) {
      expect(page.match(/can run aground/g)).toHaveLength(1);
      expect(page).not.toMatch(/\bboard\b|rudder/);
    }
    for (const page of await showWith(id, '12ft')) expect(page).not.toContain('run aground');
  }
});

test('says so if it is not known how much water the boat needs', () => {
  const answer = newAnswer();
  answer.drafts.state = { kind: 'failed', problem: 'The specs could not be loaded.' };
  expect(show(answer)).toContain('The specs could not be loaded.');
});

const nowhere = { share: 0, stretches: [] };
const point = { latDeg: 0, lonDeg: 0, timeUnixS: 0 };
const everywhere = { share: 1, stretches: [{ from: point, until: point }] };
const depths: DepthReport = {
  noChart: nowhere,
  coarseChart: nowhere,
  banks: nowhere,
  passesBermuda: false,
};
const safe = { ...route, touches: [] };
const nothing = lookedUp<never>([]);
const checkedAll = { marine: nothing, offshore: nothing, storms: nothing, thunderstorms: nothing };
const corner = (latDeg: number, lonDeg: number) => ({ latDeg, lonDeg });
const around = [corner(-1, -1), corner(-1, 1), corner(1, 1), corner(1, -1)];
const milton = { name: 'Hurricane Milton', closedAreas: [around], track: [], issuedUnixS: 0 };
const hour = { fromUnixS: 0, untilUnixS: 3600 };
const gale = { kind: 'Gale Warning', zones: [], ...hour, boatThere: hour, meetsBoat: true };
const limit = { ...point, limit: 'wind', value: 30, allowed: 25, firstTimeUnixS: 0 };

interface Wrong {
  route?: object;
  depth?: Partial<DepthReport>;
  warnings?: object;
  spareS?: number;
}
/** One of each kind, in the order of the page. A new danger of a route is an error of types here. */
const WRONG = {
  touches: { route: { touches: [point] } },
  withoutSails: { route: { withoutSails: { ...point, windKn: 60, firstTimeUnixS: 0 } } },
  wrongSideMarks: { route: { wrongSideMarks: [0] } },
  storms: { warnings: { storms: lookedUp([milton]) } },
  stormWarning: { warnings: { offshore: lookedUp([{ ...gale, kind: 'Storm Warning' }]) } },
  banks: { depth: { banks: everywhere } },
  passesBermuda: { depth: { passesBermuda: true } },
  gale: { warnings: { marine: lookedUp([gale]) } },
  brokenLimits: { route: { brokenLimits: [limit] } },
  spareS: { spareS: -60 },
} satisfies Record<keyof Dangers, Wrong> & Record<string, Wrong>;

function answerWith(wrong: Wrong[]): Answer {
  const routes = wrong.map((one) => one.route);
  const spareS = wrong.find((one) => one.spareS)?.spareS ?? null;
  const answer = newAnswer({ route: Object.assign({}, safe, ...routes) as RouteAnswer, spareS });
  const value = Object.assign({}, depths, ...wrong.map((one) => one.depth)) as DepthReport;
  answer.depth.state = { kind: 'done', value };
  const warnings = wrong.map((one) => one.warnings);
  answer.warnings = Object.assign({}, checkedAll, ...warnings) as RouteWarnings;
  return answer;
}

function showAboveChart(answer: Answer, session = new Session()): string {
  const props = { session, answer, onopen: () => undefined };
  return render(AboveChart, { props }).body;
}

test.each(Object.entries<Wrong>(WRONG))('says above the chart what is wrong: %s', (_, wrong) => {
  const answer = answerWith([wrong]);
  const [alarm = '', ...others] = listAlarms(answer, 'UTC');
  expect(others).toEqual([]);
  expect(showAboveChart(answer)).toContain(`<b>${alarm}</b>`);
  expect(showAboveChart(answer)).toContain('Read more below');
});

test('puts a Storm Warning before the reefs of Bermuda, and those before a gale', () => {
  const { passesBermuda, stormWarning, gale } = WRONG;
  const answer = answerWith([passesBermuda, gale, stormWarning]);
  expect(listAlarms(answer, 'UTC')).toEqual([
    expect.stringMatching(/^Storm Warning on the route/),
    expect.stringMatching(/^The reefs of Bermuda/),
    expect.stringMatching(/^Gale Warning on the route/),
  ]);
  expect(showAboveChart(answer)).toContain('<b>Storm Warning on the route');
});

test('keeps the order above for all kinds together', () => {
  const oneByOne = Object.values(WRONG).flatMap((wrong) => listAlarms(answerWith([wrong]), 'UTC'));
  expect(listAlarms(answerWith(Object.values(WRONG)), 'UTC')).toEqual(oneByOne);
});

test('has the same alerts above the chart as in the logbook, and in the same order', () => {
  const answer = answerWith(Object.values(WRONG));
  const alerts = show(answer).matchAll(/role="alert".*?<\/(?:div|p)>(?=<!--)/gs);
  const inLogbook = [...alerts].flatMap(([alert]) => [...alert.matchAll(/<b>(.*?)<\/b>/g)]);
  expect(inLogbook.map(([, text]) => text)).toEqual(listAlarms(answer, 'UTC'));
  expect(inLogbook).toHaveLength(Object.keys(WRONG).length);
  expect(showAboveChart(answer)).toContain(`Read this and ${inLogbook.length - 1} more below`);
});

const progress = { text: 'Searching', share: null };
const noConnection = lookedUp([], [{ reason: 'No connection.', isOutage: true }]);
const tooEarly = lookedUp([], [{ reason: 'Too early.', stretch: { from: point, until: point } }]);

interface Notice {
  /** What makes the logbook show it. */
  basis?: Partial<Basis>;
  session?: Partial<Session>;
  warnings?: object;
  leastDepth?: LeastDepth;
  depth?: PartState<DepthReport>;
  drafts?: PartState<Drafts>;
  /** What it says above the chart. */
  above: string;
}
const FAILED: PartState<DepthReport> = { kind: 'failed', problem: 'No connection.' };
const LOADING: PartState<DepthReport> = { kind: 'loading', progress };
/**
 * Everything that the logbook can show before the table of routes, by its block in Logbook.svelte, and
 * what stands above the chart on a phone. A new line there makes the test below fail until somebody
 * has decided it here. The alerts have their own tests above.
 */
const TOP_OF_LOGBOOK: Record<string, Notice[] | string> = {
  '<h2 class="skip">': 'only for a screen reader',
  'answer.exampleOfUnixS !== null': 'stands on the chart itself',
  'basis.newRun': [{ basis: { newRun: 'A new HRRR run.' }, above: 'A new HRRR run.' }],
  'session.isOutdated': [{ above: 'The fields have changed since this answer.' }],
  'basis.isFirst': [
    {
      basis: { isFirst: true },
      above: 'First answer. It is from a quick search. The full one did not finish.',
    },
    {
      basis: { isFirst: true },
      session: { progress },
      above: 'First answer. The full search is still running.',
    },
  ],
  'dangers.length > 0': 'an alert',
  dangers: 'an alert',
  '[basis.from, basis.to]': 'stands in bold below the fields',
  'place?.warning': 'stands in bold below the fields',
  waiting: [
    {
      warnings: { marine: null },
      above: 'Do not leave on this answer yet. Warnings can still come.',
    },
  ],
  'route && route.brokenLimits.length > 0': 'an alert',
  'route.brokenLimits': 'the details of an alert',
  'basis.spareS !== null && basis.spareS < 0': 'an alert',
  '<dl class="answer" id="answer">': 'comes right after the chart and the time',
  lines: 'part of that list',
  '<dt>': 'part of that list',
  isDepthFirst: [
    { leastDepth: '12ft', depth: FAILED, above: 'Take the depth as not checked.' },
    { leastDepth: '12ft', depth: FAILED, above: 'Bridges were not checked.' },
    { leastDepth: '12ft', depth: LOADING, above: 'Take the depth as not checked yet.' },
    {
      leastDepth: '12ft',
      depth: { kind: 'done', value: { ...depths, noChart: { ...everywhere, share: 0.1 } } },
      above: 'Depth was checked on only part of this route.',
    },
  ],
  'depthBox()': 'the box for all of these',
  "drafts && 'hullM' in drafts && board": [
    {
      leastDepth: '3ft',
      drafts: { kind: 'done', value: { boardDownM: 1.5, hullM: 0.36, rudder: null } },
      above: 'In water shallower than 1.50 m (4.9 ft) the board has to be partly up.',
    },
  ],
  "answer.drafts.state.kind === 'failed'": [
    {
      leastDepth: '3ft',
      drafts: { kind: 'failed', problem: 'No connection.' },
      above: 'It is not known how much water the boat needs.',
    },
  ],
  doubt: [{ above: 'The forecasts do not agree.' }],
};
/** Nothing is missing that the sailor asked for, so the same box comes after the button for the GPX. */
const END_OF_LOGBOOK: Notice[] = [
  { above: 'Depth and bridges were not checked.' },
  { depth: FAILED, above: 'Depth and bridges were not checked.' },
  { leastDepth: '12ft', above: 'Bridges were not checked.' },
];

test('has a decision for every line of the logbook before the table of routes', () => {
  const markup = logbookSource.slice(logbookSource.indexOf('</script>') + '</script>'.length);
  const top = markup.slice(0, markup.indexOf('{#if route}<RoutesTable'));
  // Every block, such as {#if}, {:else} and {#each}, by what it asks for, and every outer element.
  const blocks = /\{[#:@]\w+(?: if)? *(.*?)(?: as .*?)?\}|^<\w[^>]*>|<dt>/gm;
  const lines = [...top.matchAll(blocks)];
  expect(lines.map(([tag, question]) => question ?? tag)).toEqual(Object.keys(TOP_OF_LOGBOOK));
});

test('has what goes on and what went wrong with a search before the chart', () => {
  const order = ['<RunStatus', '<AboveChart', '<RouteChart', '<Timeline', '<Logbook'];
  const found = [...appSource.matchAll(/<(?:RunStatus|AboveChart|RouteChart|Timeline|Logbook)\b/g)];
  expect(found.map(([name]) => name)).toEqual(order);
});

const NOTICES = Object.values(TOP_OF_LOGBOOK).flatMap((notices) =>
  typeof notices === 'string' ? [] : notices,
);
const words = (html: string) => html.replace(/<.*?>/gs, '').replace(/\s+/g, ' ');

test.each([...NOTICES, ...END_OF_LOGBOOK])(
  'says it above the chart and in the logbook: $above',
  (notice) => {
    const [answer, session] = answerFor(notice);
    expect(words(showAboveChart(answer, session))).toContain(notice.above);
    expect(words(show(answer, session))).toContain(notice.above);
  },
);

const DEPTH_NOTICES = TOP_OF_LOGBOOK.isDepthFirst as Notice[];
test.each([
  ...DEPTH_NOTICES.map((notice) => ({ notice, isFirst: true })),
  ...END_OF_LOGBOOK.map((notice) => ({ notice, isFirst: false })),
])('always has one box for depth and bridges: $notice.above', ({ notice, isFirst }) => {
  const cells = [{ ...point, earliestArrivalUnixS: 0 }];
  const area = { cells, latestFinishUnixS: 3600, runs: [], notices: [] };
  const departure = { ...safe, summary: { ...route.summary, highestWavesM: null }, averages: {} };
  const departures = { departures: [departure], best: departure, runs: [], notices: [] };
  for (const more of [{}, { departures }, { route: null, area }]) {
    const hasRoute = !('area' in more);
    const [answer, session] = answerFor({ ...notice, basis: more as unknown as Partial<Basis> });
    const page = show(answer, session);
    expect(page.match(/id="depth"/g)).toHaveLength(1);
    const box = page.indexOf('id="depth"');
    expect(words(page.slice(box))).toContain('Look at every bridge on a chart.');
    const before = isFirst ? '<dl' : hasRoute ? 'Save the route as GPX' : '<h3>';
    expect(box).toBeGreaterThan(page.lastIndexOf(before, box));
    expect(page.slice(0, box).includes('Save the route as GPX')).toBe(!isFirst && hasRoute);
    expect(page.slice(0, box).includes('Wind and waves:')).toBe(!isFirst);
  }
});

function answerFor(notice: Notice): [Answer, Session] {
  const answer = answerWith([{ warnings: notice.warnings }]);
  Object.assign(answer.basis, notice.basis);
  if (notice.leastDepth) answer.basis.plan.question.leastDepth = notice.leastDepth;
  if (notice.depth) answer.depth.state = notice.depth;
  if (notice.drafts) answer.drafts.state = notice.drafts;
  const slower = { ...safe, finishUnixS: 7200 };
  const others = [{ name: 'ECMWF only', runs: [], route: slower, problem: null }];
  const value = { others, reasons: [], isClose: false, notices: [] };
  answer.comparison.state = { kind: 'done', value };
  const session = Object.assign(new Session(), { shown: answer, ...notice.session });
  return [answer, session];
}

test('says above the chart what nobody could look at, and only the bridges if all is well', () => {
  const answer = answerWith([]);
  answer.basis.plan.question.leastDepth = '12ft';
  const [, lines] = /<p>(.*?)<button/s.exec(showAboveChart(answer)) ?? [];
  expect(lines?.replace(/<!--.*?-->/g, '').trim()).toBe('Bridges were not checked.');

  answer.warnings = { ...checkedAll, storms: noConnection };
  expect(showAboveChart(answer)).toContain('Not checked, or only in part: storms.');
  answer.depth.state = { kind: 'failed', problem: 'No memory.' };
  expect(showAboveChart(answer)).toContain('in part: storms and shallow banks.');
  expect(showAboveChart(answer)).not.toContain('do not cover');

  answer.warnings = { ...checkedAll, marine: tooEarly };
  expect(showAboveChart(answer)).toContain('Warnings do not cover the whole route.');
  expect(showAboveChart(answer)).not.toContain('marine');
});

test('says of the example only that depth, bridges and warnings were not checked', () => {
  const { basis } = answerWith([]);
  const box = showAboveChart(new Answer(basis, 0));
  expect(box).toContain('Depth and bridges were not checked. Warnings were not checked.');
  expect(box).not.toContain('cover');
});
