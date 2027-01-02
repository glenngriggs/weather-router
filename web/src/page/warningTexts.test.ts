import { expect, test } from 'vitest';
import { lookedUp } from '../warnings/testFiles/lookedUp';
import type { MarineWarning, RouteWarnings } from '../warnings/routeWarnings';
import type { Storm } from '../warnings/storms';
import {
  describeAge,
  describeStormDangers,
  describeWarnings,
  describeWaiting,
  joinWarnings,
  listUncheckedParts,
} from './warningTexts';

const CHICAGO = 'America/Chicago';
const ROUTE = { zone: CHICAGO, closedAreas: [], isArea: false };
const utcS = (text: string) => Date.parse(text) / 1000;
const at = (text: string, more = {}) => ({ latDeg: 0, lonDeg: 0, timeUnixS: utcS(text), ...more });

const GALE: MarineWarning = {
  kind: 'Gale Warning',
  zones: [{ id: 'LMZ1', name: 'Manistee to Point Betsie' }],
  fromUnixS: utcS('2026-07-11T21:00Z'),
  untilUnixS: utcS('2026-07-12T09:00Z'),
  text: 'Waves of 10 feet.',
  url: 'https://example.org/LMZ1',
  boatThere: { fromUnixS: utcS('2026-07-12T04:19Z'), untilUnixS: utcS('2026-07-12T06:43Z') },
  meetsBoat: true,
};
const AREA = [at('2024-10-09T21:00Z')];
const NOTHING: RouteWarnings = {
  marine: lookedUp([]),
  offshore: lookedUp([]),
  storms: lookedUp([]),
  thunderstorms: lookedUp([]),
};

/** In the order of the page, if there are no banks or reefs in between. */
function dangersIn(...question: Parameters<typeof describeStormDangers>): string[] {
  const { storms, gales } = describeStormDangers(...question);
  return [...storms, ...gales];
}

test('says when a warning holds and when the boat is there', () => {
  const later = { ...GALE, kind: 'Storm Watch', untilUnixS: null, meetsBoat: false };
  const texts = describeWarnings({ ...NOTHING, marine: lookedUp([GALE, later], []) }, ROUTE);
  expect(texts.onRoute).toEqual([
    {
      title: 'Gale Warning',
      text: 'from Sat 16:00 to Sun 04:00 CDT, Manistee to Point Betsie. The route is there Sat 23:19 to Sun 01:43 CDT. From the National Weather Service. Waves of 10 feet.',
      url: 'https://example.org/LMZ1',
    },
  ]);
  expect(texts.atOtherTimes[0]?.text).toContain('from Sat 16:00, with no end given');
  expect(texts.notChecked).toEqual([]);
});

test('tells of every gap, and joins the parts of the route with the same one', () => {
  const stretch = (from: string, until: string) => ({ from: at(from), until: at(until) });
  const tooEarly = 'It is too early.';
  const gaps = [
    { reason: tooEarly, stretch: stretch('2026-07-11T11:00Z', '2026-07-11T13:00Z') },
    { reason: 'The feed is down.' },
    { reason: tooEarly, stretch: stretch('2026-07-11T15:00Z', '2026-07-12T13:00Z') },
  ];
  const thunderstorms = lookedUp([], [{ reason: 'No thunderstorm forecast.' }]);
  const { notChecked } = describeWarnings(
    { ...NOTHING, marine: lookedUp([GALE], gaps), thunderstorms },
    ROUTE,
  );
  expect(notChecked).toEqual([
    'Sat 06:00 to 08:00 CDT and Sat 10:00 to Sun 08:00 CDT: It is too early.',
    'The feed is down.',
    'No thunderstorm forecast.',
  ]);
});

test('names every storm first, with its strongest wind', () => {
  const storm = {
    name: 'Hurricane Milton',
    advisory: '20',
    issuedUnixS: utcS('2024-10-09T21:00Z'),
    track: [90, 105, 60].map((windKn) => at('2024-10-09T21:00Z', { windKn })),
    closedAreas: [AREA],
  } as unknown as Storm;
  const found = { ...NOTHING, storms: lookedUp([storm], []), marine: lookedUp([GALE], []) };
  const { onRoute } = describeWarnings(found, { ...ROUTE, closedAreas: [AREA] });
  expect(onRoute.map(({ title }) => title)).toEqual(['Hurricane Milton', 'Gale Warning']);
  expect(onRoute[0]?.text).toBe(
    'Wind up to 105 kn. Advisory 20 of the hurricane center, Wed 21:00 UTC. The areas where its center and its gales may go are closed for the whole passage.',
  );
  expect(describeWarnings(found, ROUTE).onRoute[0]?.text).toContain(
    'Wed 21:00 UTC. This was worked out without the areas where its center and its gales may go now. Press Route to keep out of them.',
  );
  // What was found before one of its maps failed counts too.
  const partial = { ...found, storms: lookedUp([storm], [{ reason: 'No cone for the other.' }]) };
  expect(describeWarnings(partial, { ...ROUTE, closedAreas: [AREA] }).onRoute[0]?.title).toBe(
    'Hurricane Milton',
  );
  expect(describeWarnings(partial, { ...ROUTE, closedAreas: [AREA] }).notChecked).toEqual([
    'No cone for the other.',
  ]);
});

const there = (from: string, until: string) => ({
  boatThere: { fromUnixS: utcS(from), untilUnixS: utcS(until) },
});
const zone = (name: string) => ({ zones: [{ id: name, name }] });

test('joins warnings of the same kind that follow each other on the route', () => {
  const warnings = [
    { ...GALE, ...zone('B'), ...there('2026-07-12T08:00Z', '2026-07-12T12:00Z') },
    { ...GALE, ...zone('A'), ...there('2026-07-12T04:00Z', '2026-07-12T09:00Z') },
    { ...GALE, ...zone('A'), ...there('2026-07-12T11:00Z', '2026-07-12T11:30Z') },
    { ...GALE, ...zone('C'), ...there('2026-07-13T04:00Z', '2026-07-13T09:00Z') },
    { ...GALE, kind: 'Small Craft Advisory' },
    { ...GALE, kind: 'Storm Warning', meetsBoat: false },
  ];
  expect(joinWarnings(warnings).map(({ kind, places }) => [kind, places])).toEqual([
    ['Gale Warning', ['A', 'B']],
    ['Small Craft Advisory', ['Manistee to Point Betsie']],
    ['Gale Warning', ['C']],
  ]);
  expect(joinWarnings(warnings)[0]).toMatchObject(there('2026-07-12T04:00Z', '2026-07-12T12:00Z'));
});

test('names gales and worse for the top of the page, the worst first, but no small craft advisory', () => {
  const kinds = [
    'Small Craft Advisory',
    'Gale Warning',
    'Hurricane Force Wind Watch',
    'Storm Warning',
    'Tropical Storm Warning',
    'Typhoon Warning',
    'Special Marine Warning',
    'Severe Thunderstorm Warning',
  ];
  const marine = lookedUp(
    kinds.map((kind) => ({ ...GALE, kind })),
    [],
  );
  const lines = dangersIn({ ...NOTHING, marine }, [], CHICAGO);
  expect(lines[0]).toBe(
    'Hurricane Force Wind Watch on the route Sat 23:19 to Sun 01:43 CDT: Manistee to Point Betsie.',
  );
  // The worst first. Those that are as bad stay in the order of the route.
  expect(lines.map((line) => line.split(' on the')[0])).toEqual([
    'Hurricane Force Wind Watch',
    'Typhoon Warning',
    'Storm Warning',
    'Tropical Storm Warning',
    'Gale Warning',
    'Special Marine Warning',
  ]);
});

test('names a storm at the top only if the route goes through its area', () => {
  const corner = (latDeg: number, lonDeg: number) => ({ latDeg, lonDeg });
  const storm = {
    name: 'Hurricane Milton',
    closedAreas: [[corner(-1, 1), corner(-1, 2), corner(1, 2), corner(1, 1)]],
  } as unknown as Storm;
  const storms = lookedUp([storm], []);
  const track = [at('2026-07-11T10:00Z'), at('2026-07-11T13:00Z', { lonDeg: 3 })];
  const [line] = dangersIn({ ...NOTHING, storms }, track, CHICAGO);
  expect(line).toMatch(
    /^Hurricane Milton: the route goes through the area where its center or its gales may go, Sat 06:0\d to 0[67]:\d\d CDT\. Do not sail it\.$/,
  );
  const missed = track.slice(0, 1);
  expect(dangersIn({ ...NOTHING, storms }, missed, CHICAGO)).toEqual([]);

  const cells = [0, 1.5].map((lonDeg) => ({ latDeg: 0, lonDeg }));
  const daySail = (places: typeof cells) => ({ places, fromUnixS: 0, untilUnixS: 1 });
  expect(dangersIn({ ...NOTHING, storms }, daySail(cells), CHICAGO)).toEqual([
    'Hurricane Milton: part of the area on the chart is where its center or its gales may go. Do not sail there.',
  ]);
  expect(dangersIn({ ...NOTHING, storms }, daySail(cells.slice(0, 1)), CHICAGO)).toEqual([]);
});

test('gives the highest chance of a thunderstorm', () => {
  const chance = (percent: number) =>
    at('2026-07-11T20:00Z', {
      percent,
      fromUnixS: utcS('2026-07-11T18:00Z'),
      untilUnixS: utcS('2026-07-11T21:00Z'),
    }) as RouteWarnings['thunderstorms'] extends { found: (infer T)[] } ? T : never;
  const thunderstorms = lookedUp([3, 31, 12].map(chance), []) as RouteWarnings['thunderstorms'];
  expect(describeWarnings({ ...NOTHING, thunderstorms }, ROUTE).thunderstorms).toBe(
    'Thunderstorms: at most 31 percent chance along the route, Sat 13:00 to 16:00 CDT. They can come without any warning.',
  );
  expect(describeWarnings(NOTHING, ROUTE).thunderstorms).toBe('');
});

test('names what is still loading, and nothing once all parts have answered', () => {
  const none = { marine: null, offshore: null, storms: null, thunderstorms: null };
  expect(describeWaiting(none)).toBe(
    'Still loading: marine warnings, offshore warnings, storms and the thunderstorm forecast.',
  );
  expect(describeWaiting({ ...NOTHING, storms: null })).toBe('Still loading: storms.');
  const failed = lookedUp([], [{ reason: 'No connection.' }]);
  expect(describeWaiting({ ...NOTHING, storms: failed })).toBe('');
  const before = { ...lookedUp([GALE]), isOfRouteBefore: true as const };
  expect(describeWaiting({ ...NOTHING, marine: before })).toBe('Still loading: marine warnings.');
  const marine = lookedUp([GALE], []);
  const partly = { ...none, marine };
  expect(describeWarnings(partly, ROUTE).onRoute).toHaveLength(1);
  expect(dangersIn(partly, [], CHICAGO)).toHaveLength(1);
});

test('names the parts that failed, but not water or days that nobody can check', () => {
  const failed = lookedUp([], [{ reason: 'No connection.', isOutage: true }]);
  const stretch = { from: at('2026-07-11T10:00Z'), until: at('2026-07-11T13:00Z') };
  const tooEarly = lookedUp([], [{ reason: 'Too early.', stretch }]);
  expect(listUncheckedParts({ ...NOTHING, marine: tooEarly, storms: failed })).toEqual(['storms']);
  expect(listUncheckedParts({ ...NOTHING, offshore: null, marine: failed })).toEqual([
    'marine warnings',
  ]);
});

test('takes the offshore forecasts with the other warnings, and gives a reason once', () => {
  const offshore = lookedUp([{ ...GALE, kind: 'Storm Warning' }], [{ reason: 'No zone map.' }]);
  const both = { ...NOTHING, marine: lookedUp([GALE], [{ reason: 'No zone map.' }]), offshore };
  const { onRoute, notChecked } = describeWarnings(both, ROUTE);
  expect(onRoute.map(({ title }) => title)).toEqual(['Gale Warning', 'Storm Warning']);
  expect(notChecked).toEqual(['No zone map.']);
  expect(dangersIn(both, [], CHICAGO)).toHaveLength(2);
});

test('says when the warnings are from, and which ones are older', () => {
  const at = (time: string) => lookedUp([], [], utcS(`2026-07-11T${time}Z`));
  const fresh = at('20:00');
  const all = { marine: fresh, offshore: fresh, storms: fresh, thunderstorms: null };
  expect(describeAge(all, CHICAGO)).toBe('Looked up Sat 15:00 CDT.');
  expect(describeAge({ ...all, marine: at('19:50'), storms: at('19:50') }, CHICAGO)).toBe(
    'Looked up Sat 15:00 CDT. Not looked up again since Sat 14:50 CDT: marine warnings and storms.',
  );
  const nothing = { marine: null, offshore: null, storms: null, thunderstorms: null };
  expect(describeAge(nothing, CHICAGO)).toBe('');
});

test('speaks of an area if there is no route', () => {
  const gaps = [
    {
      reason: 'It is too early.',
      stretch: { from: at('2026-07-11T11:00Z'), until: at('2026-07-11T13:00Z') },
    },
  ];
  const texts = describeWarnings(
    { ...NOTHING, marine: lookedUp([GALE], gaps) },
    { ...ROUTE, isArea: true },
  );
  expect(texts.onRoute[0]?.text).toContain('The boat can be there Sat 23:19');
  expect(texts.notChecked).toEqual(['At least in part of the area: It is too early.']);
});
