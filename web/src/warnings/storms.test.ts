import type { FeatureCollection, Position as Corner } from 'geojson';
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { distanceToAreaNm } from '../geometry';
import type { Position } from '../position';
import { loadStorms, readAdvisoryTime, type Storm } from './storms';

afterEach(() => vi.unstubAllGlobals());

const at = (time: string) => Date.parse(time) / 1000;
const MILTON_ISSUED = at('2024-10-10T03:00Z');
const DORA_ISSUED = at('2023-08-11T09:00Z');
const HOUR_S = 3600;
/** From Charleston to Antigua, in the three days after Milton's advisory. */
const ROUTE = [
  { latDeg: 32.6, lonDeg: -79.7, timeUnixS: MILTON_ISSUED },
  { latDeg: 17.2, lonDeg: -61.9, timeUnixS: at('2024-10-12T22:00Z') },
];

interface Layers {
  points: FeatureCollection;
  cone: FeatureCollection;
  wind: FeatureCollection;
}
const LAYERS: Record<string, keyof Layers> = { 5: 'points', 7: 'cone', 15: 'wind' };
const NO_FEATURES: FeatureCollection = { type: 'FeatureCollection', features: [] };
const NO_STORM: Layers = { points: NO_FEATURES, cone: NO_FEATURES, wind: NO_FEATURES };

function pastStorm(name: 'milton' | 'dora'): Layers {
  const file = readFileSync(new URL(`testFiles/${name}.json`, import.meta.url), 'utf8');
  return JSON.parse(file) as Layers;
}

interface Advisory {
  id: string;
  issuanceTime: string;
  productText: string;
}

/** Answers like the map service and the list of advisories. */
function stubStorms(layers: Layers, advisories: Advisory[] = []): void {
  vi.stubGlobal('fetch', (url: string) => {
    const layer = LAYERS[/MapServer\/(\d+)\//.exec(url)?.[1] ?? ''];
    if (layer) return Promise.resolve(Response.json(layers[layer]));
    if (url.endsWith('/types/TCM')) {
      return Promise.resolve(Response.json({ '@graph': advisories }));
    }
    const advisory = advisories.find(({ id }) => url.endsWith(`/products/${id}`));
    return Promise.resolve(
      advisory ? Response.json(advisory) : new Response(null, { status: 404 }),
    );
  });
}

const advisory = (stormId: string, issuanceTime: string, ending = ''): Advisory => ({
  id: `${stormId}-${issuanceTime}`,
  issuanceTime,
  productText: `WTNT24 KNHC 100247\nTCMAT4\n\nTROPICAL STORM NAME FORECAST/ADVISORY NUMBER  20\nNWS NATIONAL HURRICANE CENTER MIAMI FL       ${stormId}\n0300 UTC THU OCT 10 2024\n\nCENTER LOCATED NEAR 29.5N  76.3W AT 10/0300Z\nMAX SUSTAINED WINDS  30 KT WITH GUSTS TO  40 KT.\n\n${ending}\n`,
});

function change(
  collection: FeatureCollection,
  changes: Record<string, unknown>,
): FeatureCollection {
  const features = collection.features.map((feature) => ({
    ...feature,
    properties: { ...feature.properties, ...changes },
  }));
  return { ...collection, features };
}

async function load(layers: Layers, now = MILTON_ISSUED, route = ROUTE) {
  stubStorms(layers);
  const storms = await loadStorms(route, now);
  return storms.state === 'complete'
    ? { storms: storms.found, reasons: [] }
    : { storms: storms.foundSoFar, reasons: storms.gaps.map(({ reason }) => reason) };
}

async function loadOne(name: 'milton' | 'dora', now: number): Promise<Storm> {
  const [storm] = (await load(pastStorm(name), now)).storms;
  if (!storm) throw new Error('no storm');
  return storm;
}

const isIn = (place: Position, areas: Position[][]) =>
  areas.some(
    (corners) => distanceToAreaNm(place, [corners.map((c) => [c.lonDeg, c.latDeg])]) === 0,
  );

it('reads the position, the track and its times', async () => {
  const milton = await loadOne('milton', MILTON_ISSUED);
  expect(milton).toMatchObject({ name: 'Hurricane Milton', advisory: '20' });
  expect(milton.issuedUnixS).toBe(MILTON_ISSUED);
  // From the text of advisory 20.
  expect(milton.track[0]).toEqual({
    forecastHour: 0,
    latDeg: 27.6,
    lonDeg: -82,
    timeUnixS: MILTON_ISSUED,
    kind: 'Hurricane',
    windKn: 90,
    gustKn: 110,
  });
  expect(milton.track[1]).toMatchObject({ latDeg: 28.7, timeUnixS: at('2024-10-10T12:00Z') });
  expect(milton.track.at(-1)).toMatchObject({ lonDeg: -59, timeUnixS: at('2024-10-14T00:00Z') });
});

it('closes the area of gale force wind', async () => {
  const { closedAreas } = await loadOne('milton', MILTON_ISSUED);
  // The wind table of the advisory puts these inside or outside.
  expect(isIn({ latDeg: 26.5, lonDeg: -78.7 }, closedAreas)).toBe(true);
  expect(isIn({ latDeg: 29, lonDeg: -75 }, closedAreas)).toBe(true);
  expect(isIn({ latDeg: 32.3, lonDeg: -64.8 }, closedAreas)).toBe(false);
  expect(isIn({ latDeg: 25.1, lonDeg: -77.3 }, closedAreas)).toBe(false);
});

it('closes what the wind sweeps over between two forecast hours', async () => {
  const dora = await loadOne('dora', DORA_ISSUED);
  const between = { latDeg: 18.35, lonDeg: 171.2 };
  const isInOneHour = dora.windAreas.some(({ ring }) => distanceToAreaNm(between, [ring]) === 0);
  expect(isInOneHour).toBe(false);
  expect(isIn(between, dora.closedAreas.slice(dora.cone.length))).toBe(true);
});

it('keeps a storm on the date line in one piece', async () => {
  const dora = await loadOne('dora', DORA_ISSUED);
  expect(dora.track[1]).toMatchObject({ lonDeg: -178.5 });
  expect(dora.track[2]?.lonDeg).toBeCloseTo(178.9);
  expect(isIn({ latDeg: 15.5, lonDeg: 179.9 }, dora.closedAreas)).toBe(true);
  expect(isIn({ latDeg: 15.5, lonDeg: -179.9 }, dora.closedAreas)).toBe(true);
  expect(isIn({ latDeg: 15.5, lonDeg: 0 }, dora.closedAreas)).toBe(false);
  expect(isIn({ latDeg: 15.5, lonDeg: -150 }, dora.closedAreas)).toBe(false);
});

it('is complete only with every storm and its wind', async () => {
  stubStorms(pastStorm('milton'), [advisory('AL142024', '2024-10-10T02:47Z')]);
  expect((await loadStorms(ROUTE, MILTON_ISSUED)).state).toBe('complete');
  stubStorms(NO_STORM, [advisory('AL142024', '2024-10-04T21:00Z')]);
  expect(await loadStorms(ROUTE, MILTON_ISSUED)).toEqual({ state: 'complete', found: [] });
});

it.each([
  ['another storm', pastStorm('milton'), advisory('AL132024', '2024-10-10T02:50Z')],
  ['an empty map', NO_STORM, advisory('AL142024', '2024-10-10T02:47Z')],
  ['a text without a storm', NO_STORM, advisory('', '2024-10-10T02:47Z')],
  ['a list without times', NO_STORM, { ...advisory('AL142024', ''), issuanceTime: 'soon' }],
])('notices a new advisory that the map does not show: %s', async (_, layers, missing) => {
  stubStorms(layers, [missing]);
  const storms = await loadStorms(ROUTE, MILTON_ISSUED);
  expect(storms).toMatchObject({
    state: 'incomplete',
    foundSoFar: layers.points.features.length > 0 ? [{ name: 'Hurricane Milton' }] : [],
    gaps: [{ reason: expect.stringMatching(/hurricane advisor/) as string }],
  });
});

/** From the last advisory for Milton in 2024, and from that for storm EP122026. */
const LAST = `THIS IS THE LAST FORECAST/ADVISORY ISSUED BY THE NATIONAL HURRICANE
CENTER ON THIS SYSTEM. ADDITIONAL INFORMATION ON THIS SYSTEM CAN BE
FOUND IN HIGH SEAS FORECASTS ISSUED BY THE NATIONAL WEATHER
SERVICE...UNDER AWIPS HEADER NFDHSFAT1`;
const HANDED_OVER = `THIS IS THE LAST FORECAST/ADVISORY ISSUED BY THE NATIONAL HURRICANE
CENTER ON THIS SYSTEM. FUTURE INFORMATION ON THIS SYSTEM CAN BE
FOUND IN FORECAST/ ADVISORIES ISSUED BY THE CENTRAL PACIFIC
HURRICANE CENTER BEGINNING AT 1500 UTC`;
const [EARLIER, NEWEST] = ['2024-10-09T21:00Z', '2024-10-10T02:47Z'];

it.each([
  ['the last advisory', [advisory('AL142024', NEWEST, LAST)], 'complete'],
  [
    'the last advisory after another',
    [advisory('AL142024', NEWEST, LAST), advisory('AL142024', EARLIER)],
    'complete',
  ],
  [
    'an advisory for a storm that came back',
    [advisory('AL142024', NEWEST), advisory('AL142024', EARLIER, LAST)],
    'incomplete',
  ],
  [
    'the last advisory of one of two storms',
    [advisory('AL142024', NEWEST, LAST), advisory('AL132024', EARLIER)],
    'incomplete',
  ],
  [
    'an advisory that hands over to Hawaii',
    [advisory('EP122026', NEWEST, HANDED_OVER)],
    'incomplete',
  ],
  [
    'an advisory for the rain of a storm on land',
    [advisory('AL092024', NEWEST, 'NWS WEATHER PREDICTION CENTER COLLEGE PARK MD')],
    'complete',
  ],
])('knows whether a storm must be on the map after %s', async (_, advisories, state) => {
  stubStorms(NO_STORM, advisories);
  expect((await loadStorms(ROUTE, MILTON_ISSUED)).state).toBe(state);
});

/** The real last advisory for Melissa: 75 kn at 39 N 60.5 W, and on its way past Greenland. */
const MELISSA = readFileSync(
  new URL('testFiles/melissa_last_advisory.txt', import.meta.url),
  'utf8',
);
const MELISSA_ENDED = '2025-10-31T15:00Z';

async function loadAfterMelissa(productText: string, ...places: [number, number][]) {
  stubStorms(NO_STORM, [{ id: 'melissa', issuanceTime: MELISSA_ENDED, productText }]);
  const now = at(MELISSA_ENDED) + HOUR_S;
  const route = places.map(([latDeg, lonDeg], i) => ({
    latDeg,
    lonDeg,
    timeUnixS: now + i * 24 * HOUR_S,
  }));
  const storms = await loadStorms(route, now);
  return storms.state === 'complete' ? [] : storms.gaps.map(({ reason }) => reason);
}
const MIAMI_TO_NASSAU: [number, number][] = [
  [25.8, -80.1],
  [25.1, -77.4],
];

it('warns of a storm that is still strong after its last advisory', async () => {
  const reason =
    'The hurricane center has stopped its advisories for Melissa, which still had wind of up to 75 kn. Read the high seas forecast at ocean.weather.gov.';
  expect(await loadAfterMelissa(MELISSA, [41.4, -71.3], [32.4, -64.7])).toEqual([reason]);
  // South of Greenland, more than 1000 miles from where it is and close to where it goes.
  expect(await loadAfterMelissa(MELISSA, [54, -44], [53, -40])).toEqual([reason]);
  expect(await loadAfterMelissa(MELISSA, ...MIAMI_TO_NASSAU)).toEqual([]);
});

it('is quiet after the last advisory for a storm without gales', async () => {
  const weak = MELISSA.replace(/(WINDS?) +\d+ KT/g, '$1 30 KT');
  expect(await loadAfterMelissa(weak, [41.4, -71.3], [32.4, -64.7])).toEqual([]);
});

it.each([
  ['position', /CENTER LOCATED NEAR/g],
  ['wind', /MAX SUSTAINED WINDS/g],
  ['name', /MELISSA/g],
])('does not trust a last advisory whose %s it cannot read', async (_, words) => {
  const reasons = await loadAfterMelissa(MELISSA.replace(words, '...'), ...MIAMI_TO_NASSAU);
  expect(reasons).toEqual([expect.stringContaining('not on the storm map')]);
});

it('matches wind and track of an advisory between two full ones', async () => {
  // As in NHC's files for advisory 20A: the wind is for 3 hours later, the track is not.
  const milton = pastStorm('milton');
  const points = change(milton.points, { advdate: '200 AM EDT Thu Oct 10 2024' });
  const hours = ['1006', '1015', '1103', '1115', '1203', '1215', '1303'];
  const features = milton.wind.features.map((feature) => ({
    ...feature,
    properties: {
      ...feature.properties,
      validtime: `202410${hours[Number(feature.properties?.tau) / 12]}`,
    },
  }));
  const layers = { ...milton, points, wind: { ...milton.wind, features } };
  const { storms, reasons } = await load(layers, at('2024-10-10T06:10Z'));
  expect(reasons).toEqual([]);
  expect(storms[0]?.windAreas.at(-1)?.timeUnixS).toBe(at('2024-10-13T03:00Z'));
});

it('says so if the map gives no forecast hours', async () => {
  const milton = pastStorm('milton');
  const noHours = { tau: null };
  const windOnly = await load({ ...milton, wind: change(milton.wind, noHours) });
  expect(windOnly.storms).toHaveLength(1);
  expect(windOnly.reasons).toEqual([expect.stringContaining('no forecast hours')]);
  const track = await load({ ...milton, points: change(milton.points, noHours) });
  expect(track.reasons).toEqual([expect.stringContaining('no forecast hours')]);
});

it('says so if the map does not show how far the wind reaches', async () => {
  const milton = pastStorm('milton');
  const windUnknown = [expect.stringContaining('how far the strong wind of Hurricane Milton')];
  expect((await load({ ...milton, wind: NO_FEATURES })).reasons).toEqual(windUnknown);
  const oneHourMissing = milton.wind.features.filter(({ properties }) => properties?.tau !== 36);
  const wind = { ...milton.wind, features: oneHourMissing };
  expect((await load({ ...milton, wind })).reasons).toEqual(windUnknown);
  const speedUnknown = change(milton.points, { maxwind: undefined });
  const reasons = (await load({ ...milton, points: speedUnknown, wind: NO_FEATURES })).reasons;
  expect(reasons).toContainEqual(windUnknown[0]);
});

it('does not expect gale areas from a storm without gales', async () => {
  const milton = pastStorm('milton');
  const points = change(milton.points, { maxwind: 30 });
  expect((await load({ ...milton, points, wind: NO_FEATURES })).reasons).toEqual([]);
});

it('closes the same areas if the speeds arrive as text', async () => {
  const milton = pastStorm('milton');
  const asText = {
    ...milton.wind,
    features: milton.wind.features.map((feature) => ({
      ...feature,
      properties: { ...feature.properties, radii: String(feature.properties?.radii) },
    })),
  };
  expect(await load({ ...milton, wind: asText })).toEqual(await load(milton));
});

it('says so if the map does not show where the storm may go', async () => {
  const { storms, reasons } = await load({ ...pastStorm('milton'), cone: NO_FEATURES });
  expect(storms).toHaveLength(1);
  expect(reasons).toEqual([expect.stringContaining('where Hurricane Milton may go')]);
});

it('shows the other storms if one cannot be read', async () => {
  const [milton, dora] = [pastStorm('milton'), pastStorm('dora')];
  const cone = { ...milton.cone, features: [...milton.cone.features, ...dora.cone.features] };
  const { storms, reasons } = await load({ ...milton, cone });
  expect(storms).toMatchObject([{ name: 'Hurricane Milton' }]);
  expect(reasons).toEqual([expect.stringContaining('has no position')]);
});

it('names the days for which only the path of the center is known', async () => {
  // Dora as NHC published it: the last gale area is for hour 72, and at hour 96 it has 45 kn.
  const lastWind = at('2023-08-14T06:00Z');
  const routeUntil = (time: string) => [
    { latDeg: 20, lonDeg: -155, timeUnixS: DORA_ISSUED },
    { latDeg: 21, lonDeg: -158, timeUnixS: at(time) },
  ];
  const dora = await load(pastStorm('dora'), DORA_ISSUED, routeUntil('2023-08-14T06:00Z'));
  expect(dora.reasons).toEqual([]);
  expect(dora.storms[0]?.windAreas.at(-1)?.timeUnixS).toBe(lastWind);
  expect(dora.storms[0]?.track.at(-2)).toMatchObject({
    windKn: 45,
    timeUnixS: at('2023-08-15T06:00Z'),
  });

  stubStorms(pastStorm('dora'));
  const storms = await loadStorms(routeUntil('2023-08-15T06:00Z'), DORA_ISSUED);
  if (storms.state === 'complete') throw new Error('complete');
  expect(storms.gaps).toHaveLength(1);
  expect(storms.gaps[0].reason).toContain('well outside');
  expect(storms.gaps[0].stretch?.from.timeUnixS).toBeGreaterThan(lastWind);
  expect(storms.gaps[0].stretch?.until.timeUnixS).toBe(at('2023-08-15T06:00Z'));

  // Milton has lost its gales by then.
  const later = ROUTE.map((point) => ({ ...point, timeUnixS: point.timeUnixS + 72 * HOUR_S }));
  expect((await load(pastStorm('milton'), MILTON_ISSUED, later)).reasons).toEqual([]);
});

it('names the days after the forecast of a storm that is still strong', async () => {
  const milton = pastStorm('milton');
  const features = milton.points.features.filter(({ properties }) => Number(properties?.tau) <= 72);
  const points = { ...milton.points, features };
  const later = ROUTE.map((point) => ({ ...point, timeUnixS: point.timeUnixS + 72 * HOUR_S }));
  const { reasons } = await load({ ...milton, points }, MILTON_ISSUED, later);
  expect(reasons).toEqual([expect.stringContaining('well outside')]);
});

it('closes the whole path of gale areas that are cut at the date line', async () => {
  /** A square around 180 degrees in two parts, as map services cut it. */
  const cutSquare = (southDeg: number): Corner[][][] =>
    [
      [179, 180],
      [-180, -179],
    ].map(([westDeg = 0, eastDeg = 0]) => [
      [
        [westDeg, southDeg],
        [eastDeg, southDeg],
        [eastDeg, southDeg + 1],
        [westDeg, southDeg + 1],
      ],
    ]);
  const dora = pastStorm('dora');
  const gales = dora.wind.features.filter(({ properties }) => properties?.radii === 34);
  const features = gales.map((gale, i) => ({
    ...gale,
    geometry: { type: 'MultiPolygon' as const, coordinates: cutSquare(15 + 3 * i) },
  }));
  const [storm] = (await load({ ...dora, wind: { ...dora.wind, features } }, DORA_ISSUED)).storms;
  const path = storm?.closedAreas.slice(storm.cone.length) ?? [];
  expect(path).toHaveLength(gales.length - 1);
  for (const lonDeg of [179.1, 179.9, -179.9, -179.1]) {
    expect(isIn({ latDeg: 17, lonDeg }, path)).toBe(true);
    expect(isIn({ latDeg: 26, lonDeg }, path)).toBe(true);
  }
  expect(isIn({ latDeg: 17, lonDeg: 178.5 }, path)).toBe(false);
});

it('says so if the forecast of a storm is old', async () => {
  const { reasons } = await load(pastStorm('milton'), MILTON_ISSUED + 10 * HOUR_S);
  expect(reasons).toEqual(['The newest forecast for Hurricane Milton is out of date.']);
});

it.each([
  ['to Fiji', { latDeg: -18, lonDeg: 178 }, 1],
  ['to 179.5 W, near storms west of 180', { latDeg: 20, lonDeg: -179.5 }, 1],
  ['to Kauai', { latDeg: 22, lonDeg: -159.5 }, 0],
])('knows how far the US hurricane centers reach: %s', async (_, end, gaps) => {
  const route = [
    { latDeg: 21, lonDeg: -158, timeUnixS: MILTON_ISSUED },
    { ...end, timeUnixS: MILTON_ISSUED + 24 * HOUR_S },
  ];
  expect((await load(NO_STORM, MILTON_ISSUED, route)).reasons).toHaveLength(gaps);
});

it.each([
  ['1100 PM EDT Wed Oct 09 2024', '2024-10-10T03:00Z'],
  ['1200 PM CDT Wed Oct 09 2024', '2024-10-09T17:00Z'],
  ['1200 AM AST Thu Oct 10 2024', '2024-10-10T04:00Z'],
  ['500 PM HST Thu Dec 31 2026', '2027-01-01T03:00Z'],
])('reads the advisory time %s', (text, time) => {
  expect(readAdvisoryTime(text)).toBe(at(time));
});

it('refuses a time it does not know', () => {
  expect(() => readAdvisoryTime('1100 PM XYZ Wed Oct 09 2024')).toThrow('unknown time');
});

it('gives the storms of the map even if the list of advisories does not answer', async () => {
  stubStorms(pastStorm('milton'));
  const answer = fetch;
  vi.stubGlobal('fetch', (url: string) =>
    url.endsWith('/types/TCM') ? new Promise(() => undefined) : answer(url),
  );
  vi.useFakeTimers();
  try {
    const loading = loadStorms(ROUTE, MILTON_ISSUED);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(await loading).toMatchObject({
      foundSoFar: [{ name: 'Hurricane Milton' }],
      gaps: expect.arrayContaining([
        { reason: 'The list of hurricane advisories did not answer in time.' },
      ]) as unknown,
    });
  } finally {
    vi.useRealTimers();
  }
});
