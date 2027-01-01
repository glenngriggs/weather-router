import { render } from 'svelte/server';
import { expect, test } from 'vitest';
import type { RouteAnswer } from '../planning/plan';
import { lookedUp } from '../warnings/testFiles/lookedUp';
import { Answer, type Basis } from './answer.svelte';
import { boatOf } from './boats';
import Logbook from './Logbook.svelte';
import { Session } from './session.svelte';
import { sailLegs } from './testTrack';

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
    question: { mode: 'passage', course, closedAreas: [] },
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
