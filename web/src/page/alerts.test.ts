import { expect, test } from 'vitest';
import type { DaySailArea, RouteAnswer } from '../planning/plan';
import { lookedUp } from '../warnings/testFiles/lookedUp';
import type { MarineWarning, RouteWarnings } from '../warnings/routeWarnings';
import { listDangers, listNotices, listReasons } from './alerts';
import { Answer, type Basis } from './answer.svelte';
import { sailLegs } from './testTrack';

const track = sailLegs([{ headingDeg: 90, minutes: 60 }]);
const route = {
  track,
  departureUnixS: 0,
  finishUnixS: 3600,
  markPoints: [],
  windFiles: [],
  touches: [{ latDeg: 0, lonDeg: 0 }],
  wrongSideMarks: [0],
  withoutSails: null,
  notices: ['HRRR could not be loaded.', 'Both.'],
  uncheckedLimits: [{ limit: 'gust', latDeg: 0, lonDeg: 0, timeUnixS: 0 }],
} as unknown as RouteAnswer;

function answer(more: Partial<Basis> = {}): Answer {
  const plan = {
    question: { mode: 'passage', course: { start: {}, marks: [], finish: {} } },
    daySail: null,
    drawnAreas: [],
    notices: ['Clocks go forward.', 'Both.'],
    stormNotices: ['No storms known.'],
  };
  const basis = { route, area: null, departures: null, plan, ...more };
  return new Answer(basis as unknown as Basis);
}

const GALE = {
  kind: 'Gale Warning',
  zones: [],
  boatThere: { fromUnixS: 0, untilUnixS: 3600 },
  meetsBoat: true,
} as unknown as MarineWarning;
const WARNINGS: RouteWarnings = {
  marine: lookedUp([GALE], []),
  offshore: lookedUp([]),
  storms: lookedUp([]),
  thunderstorms: lookedUp([]),
};

test('names every danger of the route, and then the warnings once they are there', () => {
  const shown = answer();
  expect(listDangers(shown, 'UTC')).toEqual([
    expect.stringContaining('touches land'),
    expect.stringContaining('mark 1 on the wrong side'),
  ]);
  shown.warnings = WARNINGS;
  expect(listDangers(shown, 'UTC').slice(2)).toEqual([
    'Gale Warning on the route Thu 00:00 to 01:00 UTC.',
  ]);
});

test('has warnings for a day sail without a route too', () => {
  const area = { cells: [], windFiles: [], notices: ['Area notice.'] } as unknown as DaySailArea;
  const shown = answer({ route: null, area });
  shown.warnings = WARNINGS;
  expect(listDangers(shown, 'UTC')).toEqual(['Gale Warning in this area Thu 00:00 to 01:00 UTC.']);
  expect(listNotices(shown, 'UTC')).toContain('Area notice.');
});

test('gives every notice once, also of a limit that was not checked and of a failed chart', () => {
  const shown = answer();
  shown.comparison.state = { kind: 'done', value: { notices: ['GFS is old.'] } as never };
  shown.wind.state = { kind: 'failed', problem: 'No memory.' };
  expect(listNotices(shown, 'UTC')).toEqual([
    'Clocks go forward.',
    'Both.',
    'No storms known.',
    'HRRR could not be loaded.',
    expect.stringContaining('Your limit for gusts was not checked everywhere.'),
    'GFS is old.',
    'The wind could not be drawn on the chart. No memory.',
  ]);
});

const departed = (departureUnixS: number, hours: number) => ({
  departureUnixS,
  finishUnixS: departureUnixS + hours * 3600,
  brokenLimits: [],
  uncheckedLimits: [],
  touches: [],
  wrongSideMarks: [],
  withoutSails: null,
  summary: { sailedNm: 10, upwindShare: 0 },
  averages: { windKn: 10, currentHelpKn: 0 },
  notices: [],
  problem: null,
});

test('gives the reasons for the way in every mode, also in Departure', () => {
  const [best, slow] = [departed(0, 3), departed(3600, 4)];
  const departures = { departures: [best, slow], best, notices: [] };
  const origin = 'Best is the straight way.';
  const shown = answer({ departures, route: { ...route, origin } } as unknown as Partial<Basis>);
  shown.comparison.state = { kind: 'done', value: { reasons: ['Straight is faster.'] } as never };
  expect(listReasons(shown, 'UTC')).toEqual([
    origin,
    'Leaving Thu 00:00 beats Thu 01:00 by 1h00.',
    'Straight is faster.',
  ]);
  expect(listReasons(answer(), 'UTC')).toEqual([]);
});
