import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { DepthReport, PartOfRoute } from '../depth/checkDepths';
import { CHARTED_DEPTHS, CHARTED_M } from '../depth/depthNames';
import type { LeastDepth } from '../land/landFolder';
import { BOATS, boatOf, loadDrafts } from './boats';
import {
  describeBanks,
  describeBoard,
  describeDepth,
  describeDrafts,
  describeKeel,
  describeLegs,
  nameDepth,
} from './depthTexts';

const HOUR_S = 3600;
const NONE: PartOfRoute = { share: 0, stretches: [] };
const part = (share: number, fromHour: number, untilHour: number): PartOfRoute => ({
  share,
  stretches: [
    {
      from: { latDeg: 0, lonDeg: 0, timeUnixS: fromHour * HOUR_S },
      until: { latDeg: 0, lonDeg: 0, timeUnixS: untilHour * HOUR_S },
    },
  ],
});
const CLEAR: DepthReport = { noChart: NONE, coarseChart: NONE, banks: NONE, passesBermuda: false };
const ROUTE = { leastDepth: '6ft' as const, lengthNm: 100, zone: 'UTC' };
const describe = (value: DepthReport, more = {}) =>
  describeDepth({ kind: 'done', value }, { ...ROUTE, ...more });

test('a route counts as checked only if all of it was', () => {
  expect(describe(CLEAR).title).toBe(
    'The whole route keeps out of water that NOAA’s charts show as shallower than 6 ft at low water.',
  );
  const some = describe({ ...CLEAR, noChart: part(0.1, 2, 4), coarseChart: part(0.2, 5, 6) });
  expect(some.title).toBe('Depth was checked on only part of this route.');
  expect(some.details).toContain('There is no chart for 10 nm: Thu 02:00 to 04:00 UTC.');
  expect(some.details.join(' ')).toContain('shoals can be missing, for 20 nm: Thu 05:00 to 06:00');
  expect(describe({ ...CLEAR, noChart: part(1, 0, 9) }).title).toBe(
    'Depth and bridges were not checked on this route.',
  );
});

test('nothing looks checked while the depth is off, or not looked up, or not known', () => {
  const states = [
    describeDepth({ kind: 'done', value: CLEAR }, { ...ROUTE, leastDepth: 'off' }),
    describeDepth({ kind: 'idle' }, ROUTE),
    describeDepth({ kind: 'loading', progress: { text: '', share: null } }, ROUTE),
    describeDepth({ kind: 'failed', problem: 'No answer.' }, ROUTE),
  ];
  for (const { title } of states) expect(title).toContain('not checked');
  expect(states[3]?.details.join(' ')).toContain('No answer.');
});

test('says of every route and area that bridges were not checked', () => {
  const details =
    'The route can go under one that is too low for your mast. Look at every bridge on a chart.';
  const some = { ...CLEAR, noChart: part(0.1, 2, 4) };
  const bridges = { title: 'Bridges were not checked.', details };
  expect(describe(CLEAR).bridges).toEqual(bridges);
  expect(describe(some).bridges).toEqual(bridges);
  expect(describeDepth({ kind: 'idle' }, ROUTE).bridges).toEqual(bridges);
  expect(describeDepth({ kind: 'failed', problem: '' }, ROUTE).bridges).toEqual(bridges);
  expect(describe(CLEAR, { lengthNm: null }).bridges?.details).toContain('The boat can go under');
  for (const text of [
    describe(CLEAR, { leastDepth: 'off' }),
    describe({ ...CLEAR, noChart: part(1, 0, 9) }),
  ]) {
    expect(text.bridges).toBeNull();
    expect(text.title).toContain('Depth and bridges were not checked');
    expect(text.details.at(-1)).toContain('The route can go under a bridge that is too low');
  }
});

test('says when the board has to be partly up, from the draft in the specs', async () => {
  const board = async (id: string, leastDepth: LeastDepth) =>
    describeBoard(await loadDrafts(boatOf(id)), leastDepth);
  expect(await board('f-27', '3ft')).toEqual({
    title: 'In water shallower than 1.50 m (4.9 ft) the board has to be partly up.',
    details:
      'The boat then points worse and makes more leeway, and our speeds are for the board down. If the rudder has to come up too, the boat steers badly.',
  });
  expect(await board('f-27', '6ft')).toBeNull();
  expect(await board('f-27', 'off')).toBeNull();
  // It draws 1.83 m, and the 6 foot line of the charts is at 1.8.
  expect((await board('corsair-36', '6ft'))?.title).toContain('1.83 m (6.0 ft)');
  for (const { id, hasFixedKeel } of BOATS) {
    if (hasFixedKeel) continue;
    expect((await board(id, '3ft'))?.title, id).toContain('partly up');
    expect(await board(id, '12ft'), id).toBeNull();
  }
});

test('says that a fixed keel can run aground where the least depth is less than its draft', async () => {
  const keel = async (id: string, leastDepth: LeastDepth) =>
    describeKeel(boatOf(id).name, await loadDrafts(boatOf(id)), leastDepth);
  expect(await keel('j-109', '6ft')).toBe(
    'The keel can run aground. Choose 12 ft as the least depth: the J/109 draws 2.13 m (7.0 ft), and 6 ft allows water that is shallower.',
  );
  for (const { id, hasFixedKeel } of BOATS) {
    for (const depth of ['3ft', '6ft'] as const) {
      const said = await keel(id, depth);
      if (hasFixedKeel) expect(said, id).toContain('can run aground');
      else expect(said, id).toBeNull();
    }
    expect(await keel(id, '12ft'), id).toBeNull();
    expect(await keel(id, 'off'), id).toBeNull();
  }
  for (const id of ['j-109', 'first-36.7'])
    expect(describeBoard(await loadDrafts(boatOf(id)), '3ft'), id).toBeNull();
});

test('says what 12 ft leaves under a fixed keel, and that waves can take it', async () => {
  const say = async (id: string) => describeDrafts(boatOf(id).name, await loadDrafts(boatOf(id)));
  expect(await say('j-109')).toBe(
    'The J/109 draws 2.13 m (7.0 ft), and its keel cannot come up. 12 ft leaves 1.47 m (4.8 ft) under it where the chart has the least depth, at low water and without waves. In waves, with a heavy load or when the water is lower than on the chart, it is less and the keel can touch.',
  );
  expect(await say('first-36.7')).toContain('12 ft leaves 1.40 m (4.6 ft) under it');
});

test('the levels are those that the map files were made with', () => {
  const source = readFileSync('../map/src/weather_router_map/charts.py', 'utf8');
  const levels = /^LEVELS_M = \{(.*)\}$/m.exec(source)?.[1] ?? '';
  const made = [...levels.matchAll(/"shallow-(\w+)": ([\d.]+)/g)].map(([, name, m]) => [
    name,
    Number(m),
  ]);
  expect(Object.fromEntries(made)).toEqual(CHARTED_M);
  expect(made.map(([name]) => name)).toEqual(CHARTED_DEPTHS);
});

test('never gives the draft of the hull without the rudder', async () => {
  const say = async (id: string) => describeDrafts(boatOf(id).name, await loadDrafts(boatOf(id)));
  expect(await say('f-27')).toBe(
    'With its board down the F-27 draws 1.50 m (4.9 ft). With the board up the hull draws 0.36 m (1.2 ft) and the rudder about 0.94 m (3.1 ft), measured on a drawing of the F-27, so yours can differ.',
  );
  expect(await say('corsair-36')).toContain(
    'The rudder reaches deeper, but we do not know how deep.',
  );
});

test('the legs of the saved file are only as well checked as the route', () => {
  const legs = (value: DepthReport, leastDepth: LeastDepth = '12ft') =>
    describeLegs({ kind: 'done', value }, { leastDepth, lengthNm: 100 });
  const keep =
    'Its legs keep off the land and out of water charted as shallower than 12 ft, so it has more points than the log.';
  expect(legs(CLEAR)).toBe(`${keep} It was not checked for bridges, buoys or traffic.`);
  expect(legs({ ...CLEAR, noChart: part(0.1, 2, 4), coarseChart: part(0.05, 5, 6) })).toBe(
    `${keep} For 15 nm the depth was not checked. It was not checked for bridges, buoys or traffic.`,
  );
  expect(legs({ ...CLEAR, noChart: part(1, 0, 9) })).toContain('The depth was not checked.');
  expect(legs(CLEAR, 'off')).toBe(
    'Its legs keep off the land, so it has more points than the log. It was not checked for depth, bridges, buoys or traffic.',
  );
  const unknown = describeLegs({ kind: 'failed', problem: '' }, { leastDepth: '6ft', lengthNm: 9 });
  expect(unknown).toContain('The depth was not checked.');
});

test('speaks of a share for the area of a day sail', () => {
  const area = describe({ ...CLEAR, noChart: { ...NONE, share: 0.4 } }, { lengthNm: null });
  expect(area.title).toContain('part of this area');
  expect(area.details[0]).toBe('There is no chart in 40 percent of it.');
});

test('has a few words for tables', () => {
  const on = { leastDepth: '6ft' as const, lengthNm: 100 };
  const gap = { ...CLEAR, noChart: part(0.1, 0, 1), banks: part(0.1, 0, 1) };
  expect(nameDepth(CLEAR, on)).toEqual([]);
  expect(nameDepth(gap, on)).toEqual(['crosses shallow banks', 'depth not checked for 10 nm']);
  expect(nameDepth(undefined, on)).toEqual(['depth not checked']);
  expect(nameDepth(gap, { ...on, leastDepth: 'off' })).toEqual(['crosses shallow banks']);
});

test('warns of banks and of Bermuda, and that the map of the banks is coarse', () => {
  const warn = (report: Partial<DepthReport>) =>
    describeBanks({ ...CLEAR, ...report }, { zone: 'UTC', isArea: false });
  expect(warn({})).toEqual([]);
  const [banks] = warn({ banks: part(0.3, 1, 3) });
  expect(banks).toContain('crosses shallow banks, Thu 01:00 to 03:00 UTC');
  expect(banks).toContain('GEBCO');
  expect(banks).toContain('too coarse near shore');
  expect(warn({ passesBermuda: true })[0]).toContain('reefs of Bermuda');
});
