import { expect, test } from 'vitest';
import type { Basis } from './answer.svelte';
import { answerLines, type LineContext } from './answerLines';
import { courseChanges } from './courseChanges';
import { sailLegs } from './testTrack';

const track = sailLegs([
  { headingDeg: 45, minutes: 120 },
  { headingDeg: -45, minutes: 60, windKn: 21 },
]).map((point) => ({ ...point, gustKn: 27 }));
const context = (more: Partial<LineContext> = {}): LineContext => ({
  changes: courseChanges(track),
  timeUnixS: 0,
  startZone: 'America/Chicago',
  finishZone: 'America/Detroit',
  wind: null,
  near: () => 'near here',
  heading: (deg) => `${Math.round(deg)} T`,
  ...more,
});
const basis = (mode: string, more: object = {}) =>
  ({
    route: {
      departureUnixS: 0,
      finishUnixS: 180 * 60,
      track,
      markPoints: [90],
      summary: { strongestGustKn: 27 },
    },
    area: null,
    spareS: null,
    plan: { question: { mode, departureUnixS: 0, course: { start: { latDeg: 0, lonDeg: 0 } } } },
    ...more,
  }) as unknown as Basis;
const texts = (...args: Parameters<typeof answerLines>) =>
  answerLines(...args).map(({ term, value, detail }) => `${term}: ${value} (${detail})`);

test('gives the arrival in the zone of the finish and the rest in that of the start', () => {
  expect(texts(basis('race'), context())).toEqual([
    'Arrive: Wed 22:00 EST (after 3h00)',
    'Next change: Wed 20:00 to 315 T (tack, near here)',
    'Worst wind: 21 kn, Wed 20:00 (gusts to 27 kn, near here)',
  ]);
});

test('does not speak as if it knew all gusts where a part of the route has none', () => {
  const route = (known: number, strongestGustKn: number | null) => {
    const points = track.map((point, i) => (i < known ? point : { ...point, gustKn: null }));
    const more = { finishUnixS: 180 * 60, markPoints: [90], summary: { strongestGustKn } };
    return { route: { departureUnixS: 0, track: points, ...more } };
  };
  const worst = (...args: Parameters<typeof route>) =>
    texts(basis('race', route(...args)), context())[2];
  expect(worst(100, 27)).toContain('(highest known gust 27 kn, near here)');
  expect(worst(0, null)).toContain('(gusts not in the forecast, near here)');
  expect(worst(track.length, 27)).toContain('(gusts to 27 kn, near here)');
});

test('follows the slider and says when there is nothing left to change', () => {
  const [, line] = texts(basis('race'), context({ timeUnixS: 7300 }));
  expect(line).toBe('Next change: none (hold this course to the end)');
});

test('Departure starts with the time to leave', () => {
  expect(texts(basis('departure'), context())[0]).toBe('Leave: Wed 18:00 CST ()');
});

test('a day sail says when to turn, and that it is late', () => {
  const lines = texts(basis('daySail', { spareS: -900 }), context());
  expect(lines[0]).toBe('Turn: Wed 19:30 CST (near here)');
  expect(lines[1]).toBe('Back: Wed 22:00 EST (after 3h00, 0h15 too late)');
});

test('an area says how far the boat gets', () => {
  const cells = [{ latDeg: 0, lonDeg: 0.5, earliestArrivalUnixS: 3600, spareS: 0 }];
  const area = { latestFinishUnixS: 6 * 3600, cells };
  expect(texts(basis('daySail', { route: null, area }), context())).toEqual([
    'Back by: Thu 00:00 CST (after 6h00)',
    'Furthest: 30 nm out (near here, there at Wed 19:00)',
  ]);
});
