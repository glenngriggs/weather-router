import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RoutePoint } from '../geometry';
import { foundIn, gapsIn, type Checked, type Gap } from './checked';
import { WarningWatch, type MarineWarning, type RouteWarnings } from './routeWarnings';
import type { Whereabouts } from './samples';
import { loadThunderstormChances } from './thunderstorms';

vi.mock('./thunderstorms');

const at = (time: string) => Date.parse(time) / 1000;
const NOW = at('2026-12-31T00:00Z');
const NEVER_LOADED = { features: undefined };

/** One degree square with its corner in the south west. */
const square = (westDeg: number, southDeg: number) => ({
  type: 'Polygon',
  coordinates: [
    [
      [westDeg, southDeg],
      [westDeg + 1, southDeg],
      [westDeg + 1, southDeg + 1],
      [westDeg, southDeg + 1],
    ],
  ],
});
const zone = (id: string, westDeg: number, southDeg: number) => ({
  type: 'Feature',
  geometry: square(westDeg, southDeg),
  properties: { id, name: `Zone ${id}` },
});
const alert = (event: string, zoneIds: string[], more = {}, geometry: unknown = null) => ({
  geometry,
  properties: {
    event,
    status: 'Actual',
    description: `* WHAT...${event} here.\n\n* WHERE...There.`,
    geocode: { UGC: zoneIds },
    effective: '2026-12-31T00:00:00Z',
    onset: '2026-12-31T06:00:00Z',
    expires: '2026-12-31T08:00:00Z',
    ends: '2026-12-31T18:00:00Z',
    parameters: { VTEC: ['/O.NEW/'] },
    ...more,
  },
});

const feed = (...features: unknown[]) => ({ updated: '2026-12-30T23:55:00Z', features });

/** There is always a warning somewhere. */
const FAR_AWAY = alert('Small Craft Advisory', ['ANZ002']);

/** West to east along 40.5 N, through a coastal and then an offshore zone, and out of both. */
const ROUTE: RoutePoint[] = [
  { latDeg: 40.5, lonDeg: -71.9, timeUnixS: at('2026-12-31T01:00Z') },
  { latDeg: 40.5, lonDeg: -69.0, timeUnixS: at('2026-12-31T21:00Z') },
];
const ZONES = {
  coastal: [zone('ANZ001', -72, 40), zone('ANZ002', -72, 42)],
  offshore: [zone('ANZ800', -71, 40)],
};
const OFFSHORE_TEXT =
  'ANZ800-311500-\nZone-\n\n...GALE WARNING...\n\n.TODAY...W winds 35 kt.\n\n$$';

/** What the services answer. A test changes it before it loads. */
let answers: {
  alerts: Record<string, unknown>;
  coastal: unknown;
  offshore: unknown;
  text: string;
  storms: unknown;
};

beforeEach(() => {
  answers = {
    alerts: feed(FAR_AWAY),
    coastal: { features: ZONES.coastal },
    offshore: { features: ZONES.offshore },
    text: OFFSHORE_TEXT,
    storms: { features: [] },
  };
  vi.stubGlobal('fetch', (url: string) => Promise.resolve(Response.json(answerFor(url))));
  vi.mocked(loadThunderstormChances).mockResolvedValue({ state: 'complete', found: [] });
});
afterEach(() => vi.unstubAllGlobals());

function answerFor(url: string): unknown {
  if (url.includes('/alerts/')) return answers.alerts;
  if (url.includes('/types/TCM')) return { '@graph': [] };
  if (url.includes('/types/OFF/')) {
    return { productText: answers.text, issuanceTime: '2026-12-30T21:00:00Z' };
  }
  if (url.includes('tropical')) return answers.storms;
  return url.includes('MapServer/5') ? answers.coastal : answers.offshore;
}

/** Every state that the page gets to show, one after the other. */
function follow(where: Whereabouts = ROUTE) {
  const shown: RouteWarnings[] = [];
  const watch = new WarningWatch(where, (warnings) => shown.push(warnings));
  return { shown, watch, done: watch.lookUp(NOW) };
}

type AllWarnings = { [Name in keyof RouteWarnings]: NonNullable<RouteWarnings[Name]> };

async function loadAll(where: Whereabouts = ROUTE): Promise<AllWarnings> {
  const { shown, done } = follow(where);
  await done;
  return shown.at(-1) as AllWarnings;
}

/** The list of warnings, and those of the offshore forecasts. */
async function loadMarine(
  where: Whereabouts = ROUTE,
): Promise<{ warnings: MarineWarning[]; gaps: Gap[] }> {
  const { marine, offshore } = await loadAll(where);
  return {
    warnings: [...foundIn(marine), ...foundIn(offshore)],
    gaps: [...gapsIn(marine), ...gapsIn(offshore)],
  };
}

const kindsOf = (warnings: MarineWarning[]) => warnings.map(({ kind }) => kind);

it('finds warnings for zones on the route, and none for a zone far from it', async () => {
  answers.alerts = feed(
    alert('Small Craft Advisory', ['ANZ001', 'ANZ002']),
    alert('Storm Warning', ['ANZ002']),
    alert('Gale Warning', ['ANZ001'], { status: 'Test' }),
  );
  const { warnings } = await loadMarine();
  expect(kindsOf(warnings)).toEqual(['Small Craft Advisory', 'Gale Warning']);
  expect(warnings[0]).toMatchObject({
    zones: [{ id: 'ANZ001', name: 'Zone ANZ001' }],
    fromUnixS: at('2026-12-31T06:00Z'),
    untilUnixS: at('2026-12-31T18:00Z'),
    text: 'Small Craft Advisory here.',
    meetsBoat: true,
  });
});

it('tells whether a warning is over before the boat gets there', async () => {
  answers.alerts = feed(
    alert('Gale Warning', ['ANZ001'], { onset: null, ends: '2026-12-31T00:30:00Z' }),
    alert('Storm Warning', ['ANZ001'], { ends: null }),
    alert('Marine Weather Statement', ['ANZ001'], { ends: null, parameters: {} }),
  );
  const { warnings } = await loadMarine();
  expect(warnings.slice(0, 3)).toMatchObject([
    { meetsBoat: false },
    { untilUnixS: null, meetsBoat: true },
    { untilUnixS: at('2026-12-31T08:00Z') },
  ]);
});

it('goes by the area of a squall, not by its whole zone', async () => {
  const [near, far] = [square(-71.5, 40.2), square(-71.5, 41.2)];
  answers.alerts = feed(
    alert('Special Marine Warning', ['ANZ001'], {}, near),
    alert('Special Marine Warning', ['ANZ001'], {}, far),
  );
  expect((await loadMarine()).warnings).toHaveLength(2);
});

it('names the part of the route without warnings', async () => {
  const { gaps } = await loadMarine();
  expect(gaps).toHaveLength(2);
  expect(gaps[0]?.reason).toContain('gives no warnings');
  expect(gaps[0]?.stretch?.from.lonDeg).toBeCloseTo(-69.93, 1);
  expect(gaps[0]?.stretch?.until.lonDeg).toBe(-69);
  expect(gaps[1]?.reason).toContain('Offshore');
  expect(gaps[1]?.stretch?.from.lonDeg).toBeCloseTo(-70.93, 1);
});

it('says so if the passage goes on after the last warnings', async () => {
  const later = ROUTE.map((point) => ({ ...point, timeUnixS: point.timeUnixS + 72 * 3600 }));
  const { gaps } = await loadMarine(later);
  expect(gaps.at(-1)?.reason).toContain('too early');
});

it('never shows a failed source as no warnings', async () => {
  answers.alerts = NEVER_LOADED;
  answers.storms = NEVER_LOADED;
  vi.mocked(loadThunderstormChances).mockRejectedValue(new Error('No file.'));
  const { marine, offshore, storms, thunderstorms } = await loadAll();
  expect(marine).toMatchObject({
    state: 'incomplete',
    foundSoFar: [],
    gaps: [{ reason: 'The list of marine warnings has an unknown layout.' }, {}, {}],
  });
  expect(offshore).toMatchObject({ state: 'complete', found: [{ kind: 'Gale Warning' }] });
  expect(storms).toMatchObject({ state: 'incomplete', foundSoFar: [] });
  expect(thunderstorms).toMatchObject({
    state: 'incomplete',
    foundSoFar: [],
    gaps: [{ reason: 'No file.' }],
  });
});

it('checks nothing without the map of the zones', async () => {
  answers.coastal = { error: { code: 500 } };
  const { marine, offshore } = await loadAll();
  expect(offshore).toEqual(marine);
  expect(marine).toMatchObject({
    state: 'incomplete',
    foundSoFar: [],
    gaps: [{ reason: expect.stringContaining('map of the warning zones') as string }],
  });
});

it('finds a squall by its own area if its zone is not near or not on the map', async () => {
  const onRoute = square(-71.5, 40.2);
  answers.alerts = feed(
    alert('Special Marine Warning', ['ANZ777'], {}, onRoute),
    alert('Marine Weather Statement', ['ANZ002'], {}, onRoute),
  );
  const { warnings } = await loadMarine();
  expect(warnings.slice(0, 2)).toMatchObject([
    { kind: 'Special Marine Warning', url: expect.stringContaining('ANZ777') as string },
    { kind: 'Marine Weather Statement', zones: [] },
  ]);
});

const IN_COASTAL_ZONE: RoutePoint[] = [
  { latDeg: 40.5, lonDeg: -71.8, timeUnixS: at('2026-12-31T01:00Z') },
  { latDeg: 40.5, lonDeg: -71.3, timeUnixS: at('2026-12-31T05:00Z') },
];

it('is complete if everything was there', async () => {
  answers.alerts = feed(alert('Gale Warning', ['ANZ001']));
  expect(await loadMarine(IN_COASTAL_ZONE)).toMatchObject({ warnings: [{}], gaps: [] });
});

it('names zones with a warning that are not on the map', async () => {
  answers.alerts = feed(alert('Gale Warning', ['ANZ001', 'ANZ011']));
  const { warnings, gaps } = await loadMarine(IN_COASTAL_ZONE);
  expect(warnings).toHaveLength(1);
  expect(gaps).toEqual([
    { reason: expect.stringContaining('not on the zone map: ANZ011.') as string },
  ]);
});

it.each([
  ['status', { status: undefined }, 1],
  ['event', { event: undefined }, 0],
  ['zones', { geocode: {} }, 0],
  ['times', { onset: undefined, effective: undefined }, 0],
])('says so if a warning has no %s', async (_, change, shown) => {
  answers.alerts = feed(alert('Gale Warning', ['ANZ001'], change));
  const { warnings, gaps } = await loadMarine(IN_COASTAL_ZONE);
  expect(warnings).toHaveLength(shown);
  expect(gaps).toMatchObject([{ reason: expect.stringContaining('unknown layout') as string }]);
});

it.each([
  ['is old', { updated: '2026-12-28T00:00:00Z' }],
  ['is from later today', { updated: '2026-12-31T00:10:00Z' }],
  ['has no time', { updated: undefined }],
])('says so if the list of warnings %s', async (_, change) => {
  answers.alerts = { ...feed(FAR_AWAY), ...change };
  const { gaps } = await loadMarine(IN_COASTAL_ZONE);
  expect(gaps).toMatchObject([
    { reason: expect.stringContaining('clock of this device') as string },
  ]);
});

it.each(['coastal', 'offshore'] as const)(
  'does not trust an empty map of %s zones',
  async (layer) => {
    answers[layer] = { features: [] };
    const { marine } = await loadAll();
    expect(gapsIn(marine)).toMatchObject([
      { reason: expect.stringContaining('map of the warning zones') as string },
    ]);
  },
);

it('does not trust a map that is cut short', async () => {
  answers.coastal = { features: ZONES.coastal, exceededTransferLimit: true };
  const { marine } = await loadAll(IN_COASTAL_ZONE);
  expect(gapsIn(marine)).toMatchObject([
    { reason: expect.stringContaining('map of the warning zones') as string },
  ]);
});

it('gives a plain reason if a field is gone', async () => {
  answers.storms = { features: [{ properties: {} }] };
  const { storms } = await loadAll(IN_COASTAL_ZONE);
  expect(storms).toMatchObject({
    state: 'incomplete',
    gaps: [{ reason: 'An answer from the weather service has an unknown layout.' }],
  });
});

it('allows for a clock that is a little slow', async () => {
  answers.alerts = { ...feed(FAR_AWAY), updated: '2026-12-31T00:03:00Z' };
  expect((await loadMarine(IN_COASTAL_ZONE)).gaps).toEqual([]);
});

it('does not trust an empty list of warnings', async () => {
  answers.alerts = feed();
  const { gaps } = await loadMarine(IN_COASTAL_ZONE);
  expect(gaps).toMatchObject([{ reason: expect.stringContaining('came empty') as string }]);
});

/** Holds back what this part of an address asks for, until the test lets it go. */
function holdBack(part: string) {
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => (release = resolve));
  const answer = (url: string) => Response.json(answerFor(url));
  vi.stubGlobal('fetch', (url: string) =>
    url.includes(part) ? released.then(() => answer(url)) : Promise.resolve(answer(url)),
  );
  return { release };
}

it('shows a gale at once, however slow the other parts are', async () => {
  vi.mocked(loadThunderstormChances).mockReturnValue(new Promise(() => undefined));
  const { release } = holdBack('/types/OFF/');
  answers.alerts = feed(alert('Gale Warning', ['ANZ001']));
  const { shown } = follow();
  expect(shown).toEqual([{ marine: null, offshore: null, storms: null, thunderstorms: null }]);
  await vi.waitFor(() => {
    const { marine } = shown.at(-1) ?? {};
    expect(marine && kindsOf(foundIn(marine))).toEqual(['Gale Warning']);
  });
  expect(shown.at(-1)).toMatchObject({ offshore: null, thunderstorms: null });
  release();
  await vi.waitFor(() => {
    expect(shown.at(-1)?.offshore).toMatchObject({ found: [{ kind: 'Gale Warning' }] });
  });
  expect(shown.at(-1)?.thunderstorms).toBeNull();
});

it('calls a part not checked after 45 seconds, and still takes a late answer', async () => {
  vi.useFakeTimers();
  try {
    let answer: (chances: Checked<never>) => void = () => undefined;
    vi.mocked(loadThunderstormChances).mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    );
    const { shown, done } = follow();
    await vi.advanceTimersByTimeAsync(44_000);
    expect(shown.at(-1)?.thunderstorms).toBeNull();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(shown.at(-1)?.thunderstorms).toMatchObject({
      state: 'incomplete',
      foundSoFar: [],
      gaps: [{ reason: 'The thunderstorm forecast did not answer in time.' }],
    });
    answer({ state: 'complete', found: [] });
    await done;
    expect(shown.at(-1)?.thunderstorms).toMatchObject({ state: 'complete', found: [] });
  } finally {
    vi.useRealTimers();
  }
});

/** A day sail from the middle of the coastal zone, 30 miles in all directions. */
const AREA = {
  places: Array.from({ length: 31 * 31 }, (_, i) => ({
    latDeg: 40 + Math.floor(i / 31) / 30,
    lonDeg: -72 + (i % 31) / 30,
  })),
  fromUnixS: at('2026-12-31T01:00Z'),
  untilUnixS: at('2026-12-31T07:00Z'),
};

it('finds a small squall anywhere in the area of a day sail', async () => {
  const squall = (westDeg: number, southDeg: number) => ({
    type: 'Polygon',
    coordinates: [
      [
        [westDeg, southDeg],
        [westDeg + 0.02, southDeg],
        [westDeg + 0.02, southDeg + 0.02],
        [westDeg, southDeg + 0.02],
      ],
    ],
  });
  const corners = [0.01, 0.35, 0.7, 0.97].flatMap((east) =>
    [0.01, 0.35, 0.7, 0.97].map((north) => squall(-72 + east, 40 + north)),
  );
  answers.alerts = feed(
    ...corners.map((corner) => alert('Special Marine Warning', ['ANZ001'], {}, corner)),
  );
  const { marine } = await loadAll(AREA);
  expect(foundIn(marine)).toHaveLength(corners.length);
  expect(foundIn(marine)[0]).toMatchObject({
    boatThere: { fromUnixS: AREA.fromUnixS, untilUnixS: AREA.untilUnixS },
    meetsBoat: true,
  });
});

it('finds a warning that comes out later, and looks at the map of the zones only once', async () => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', (url: string) => {
    asked.push(url);
    return Promise.resolve(Response.json(answerFor(url)));
  });
  const { shown, watch, done } = follow(IN_COASTAL_ZONE);
  await done;
  expect(shown.at(-1)?.marine).toMatchObject({ state: 'complete', found: [], lookedUpUnixS: NOW });
  const ofZones = () => asked.filter((url) => url.includes('nws_reference_map')).length;
  const before = ofZones();
  answers.alerts = feed(alert('Gale Warning', ['ANZ001']));
  await watch.lookUp(NOW + 600);
  expect(shown.at(-1)?.marine).toMatchObject({
    found: [{ kind: 'Gale Warning' }],
    lookedUpUnixS: NOW + 600,
  });
  expect(ofZones()).toBe(before);
});

it('keeps the warnings and their time if they cannot be looked up again', async () => {
  answers.alerts = feed(alert('Gale Warning', ['ANZ001']));
  const { shown, watch, done } = follow();
  await done;
  answers.alerts = NEVER_LOADED;
  answers.text = 'Nothing.';
  for (const lookedUpUnixS of [NOW + 600, NOW + 1200]) {
    await watch.lookUp(lookedUpUnixS);
    const { marine, offshore, storms } = shown.at(-1) ?? {};
    expect(marine).toMatchObject({ foundSoFar: [{ kind: 'Gale Warning' }], lookedUpUnixS: NOW });
    expect(marine && gapsIn(marine).map(({ reason }) => reason)).toEqual([
      'The list of marine warnings has an unknown layout.',
      expect.stringContaining('gives no warnings'),
      expect.stringContaining('Offshore'),
    ]);
    expect(offshore).toMatchObject({ foundSoFar: [{ kind: 'Gale Warning' }], lookedUpUnixS: NOW });
    expect(storms).toMatchObject({ state: 'complete', lookedUpUnixS });
  }
  answers.alerts = feed(FAR_AWAY);
  await watch.lookUp(NOW + 1800);
  const { marine } = shown.at(-1) ?? {};
  expect(marine).toMatchObject({ lookedUpUnixS: NOW + 1800 });
  expect(marine && foundIn(marine)).toEqual([]);
});

it('keeps the warnings of the route before until the services answer, and if they do not', async () => {
  answers.alerts = feed(alert('Special Marine Warning', ['ANZ001']));
  const before = await loadAll();
  answers.alerts = NEVER_LOADED;
  const shown: RouteWarnings[] = [];
  const watch = new WarningWatch(ROUTE, (warnings) => shown.push(warnings), before);
  const first = shown[0]?.marine ?? null;
  expect(foundIn(first)).toMatchObject([{ kind: 'Special Marine Warning' }]);
  // Nobody has looked for this route yet, and the page has to say so.
  expect(first?.isOfRouteBefore).toBe(true);
  await watch.lookUp(NOW + 600);
  const last = shown.at(-1)?.marine ?? null;
  expect(foundIn(last)).toMatchObject([{ kind: 'Special Marine Warning' }]);
  expect(last).toMatchObject({ state: 'incomplete', lookedUpUnixS: NOW });
  expect(last?.isOfRouteBefore).toBeUndefined();
  expect(shown.at(-1)?.storms).toEqual({ state: 'complete', found: [], lookedUpUnixS: NOW + 600 });
});

it('does not ask again while it still waits for the answers', async () => {
  const { release } = holdBack('/alerts/');
  const { shown, watch, done } = follow(IN_COASTAL_ZONE);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const fetching = vi.spyOn(globalThis, 'fetch');
  await watch.lookUp(NOW + 70);
  expect(fetching).not.toHaveBeenCalled();
  release();
  await done;
  expect(shown.at(-1)?.marine?.lookedUpUnixS).toBe(NOW);
  await watch.lookUp(NOW + 600);
  expect(shown.at(-1)?.marine?.lookedUpUnixS).toBe(NOW + 600);
});
