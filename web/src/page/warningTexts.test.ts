import { expect, test } from 'vitest';
import { checked } from '../warnings/checked';
import type { MarineWarning, RouteWarnings } from '../warnings/routeWarnings';
import type { Storm } from '../warnings/storms';
import {
  describeStormDangers,
  describeWarnings,
  describeWaiting,
  joinWarnings,
} from './warningTexts';

const CHICAGO = 'America/Chicago';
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
  marine: checked([], []),
  offshore: checked([], []),
  storms: checked([], []),
  thunderstorms: checked([], []),
};

test('says when a warning holds and when the boat is there', () => {
  const later = { ...GALE, kind: 'Storm Watch', untilUnixS: null, meetsBoat: false };
  const texts = describeWarnings({ ...NOTHING, marine: checked([GALE, later], []) }, CHICAGO, []);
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
  const thunderstorms = checked([], [{ reason: 'No thunderstorm forecast.' }]);
  const { notChecked } = describeWarnings(
    { ...NOTHING, marine: checked([GALE], gaps), thunderstorms },
    CHICAGO,
    [],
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
  const found = { ...NOTHING, storms: checked([storm], []), marine: checked([GALE], []) };
  const { onRoute } = describeWarnings(found, CHICAGO, [AREA]);
  expect(onRoute.map(({ title }) => title)).toEqual(['Hurricane Milton', 'Gale Warning']);
  expect(onRoute[0]?.text).toBe(
    'Wind up to 105 kn. Advisory 20 of the hurricane center, Wed 21:00 UTC. The areas where its center and its gales may go are closed for the whole passage.',
  );
  expect(describeWarnings(found, CHICAGO, []).onRoute[0]?.text).toContain(
    'Wed 21:00 UTC. This was worked out without the areas where its center and its gales may go now. Press Route to keep out of them.',
  );
  // What was found before one of its maps failed counts too.
  const partial = { ...found, storms: checked([storm], [{ reason: 'No cone for the other.' }]) };
  expect(describeWarnings(partial, CHICAGO, [AREA]).onRoute[0]?.title).toBe('Hurricane Milton');
  expect(describeWarnings(partial, CHICAGO, [AREA]).notChecked).toEqual(['No cone for the other.']);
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

test('names gales and worse on the route for the top of the page, but no small craft advisory', () => {
  const kinds = [
    'Small Craft Advisory',
    'Gale Warning',
    'Hurricane Force Wind Watch',
    'Storm Warning',
    'Tropical Storm Warning',
    'Special Marine Warning',
    'Severe Thunderstorm Warning',
  ];
  const marine = checked(
    kinds.map((kind) => ({ ...GALE, kind })),
    [],
  );
  const lines = describeStormDangers({ ...NOTHING, marine }, { track: [], area: null }, CHICAGO);
  expect(lines[0]).toBe(
    'Gale Warning on the route Sat 23:19 to Sun 01:43 CDT: Manistee to Point Betsie.',
  );
  expect(lines.map((line) => line.split(' on the')[0])).toEqual([
    kinds[1],
    kinds[2],
    kinds[3],
    kinds[4],
    kinds[5],
  ]);
});

test('names a storm at the top only if the route goes through its area', () => {
  const corner = (latDeg: number, lonDeg: number) => ({ latDeg, lonDeg });
  const storm = {
    name: 'Hurricane Milton',
    closedAreas: [[corner(-1, 1), corner(-1, 2), corner(1, 2), corner(1, 1)]],
  } as unknown as Storm;
  const storms = checked([storm], []);
  const track = [at('2026-07-11T10:00Z'), at('2026-07-11T13:00Z', { lonDeg: 3 })];
  const [line] = describeStormDangers({ ...NOTHING, storms }, { track, area: null }, CHICAGO);
  expect(line).toMatch(
    /^Hurricane Milton: the route goes through the area where its center or its gales may go, Sat 06:0\d to 0[67]:\d\d CDT\. Do not sail it\.$/,
  );
  const missed = { track: track.slice(0, 1), area: null };
  expect(describeStormDangers({ ...NOTHING, storms }, missed, CHICAGO)).toEqual([]);

  const cells = [0, 1.5].map((lonDeg) => ({ latDeg: 0, lonDeg }));
  const daySail = (area: typeof cells) => ({ track: [], area });
  expect(describeStormDangers({ ...NOTHING, storms }, daySail(cells), CHICAGO)).toEqual([
    'Hurricane Milton: part of the area on the chart is where its center or its gales may go. Do not sail there.',
  ]);
  expect(describeStormDangers({ ...NOTHING, storms }, daySail(cells.slice(0, 1)), CHICAGO)).toEqual(
    [],
  );
});

test('gives the highest chance of a thunderstorm', () => {
  const chance = (percent: number) =>
    at('2026-07-11T20:00Z', {
      percent,
      fromUnixS: utcS('2026-07-11T18:00Z'),
      untilUnixS: utcS('2026-07-11T21:00Z'),
    }) as RouteWarnings['thunderstorms'] extends { found: (infer T)[] } ? T : never;
  const thunderstorms = checked([3, 31, 12].map(chance), []) as RouteWarnings['thunderstorms'];
  expect(describeWarnings({ ...NOTHING, thunderstorms }, CHICAGO, []).thunderstorms).toBe(
    'Thunderstorms: at most 31 percent chance along the route, Sat 13:00 to 16:00 CDT. They can come without any warning.',
  );
  expect(describeWarnings(NOTHING, CHICAGO, []).thunderstorms).toBe('');
});

test('names what is still loading, and nothing once all parts have answered', () => {
  const none = { marine: null, offshore: null, storms: null, thunderstorms: null };
  expect(describeWaiting(none)).toBe(
    'Still loading: marine warnings, offshore warnings, storms and the thunderstorm forecast.',
  );
  expect(describeWaiting({ ...NOTHING, storms: null })).toBe('Still loading: storms.');
  const failed = checked([], [{ reason: 'No connection.' }]);
  expect(describeWaiting({ ...NOTHING, storms: failed })).toBe('');
  const marine = checked([GALE], []);
  const partly = { ...none, marine };
  expect(describeWarnings(partly, CHICAGO, []).onRoute).toHaveLength(1);
  expect(describeStormDangers(partly, { track: [], area: null }, CHICAGO)).toHaveLength(1);
});

test('takes the offshore forecasts with the other warnings, and gives a reason once', () => {
  const offshore = checked([{ ...GALE, kind: 'Storm Warning' }], [{ reason: 'No zone map.' }]);
  const both = { ...NOTHING, marine: checked([GALE], [{ reason: 'No zone map.' }]), offshore };
  const { onRoute, notChecked } = describeWarnings(both, CHICAGO, []);
  expect(onRoute.map(({ title }) => title)).toEqual(['Gale Warning', 'Storm Warning']);
  expect(notChecked).toEqual(['No zone map.']);
  expect(describeStormDangers(both, { track: [], area: null }, CHICAGO)).toHaveLength(2);
});
