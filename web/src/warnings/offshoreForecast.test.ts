import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import type { MarineZone } from './marineZones';
import { loadOffshoreWarnings, readForecast } from './offshoreForecast';

afterEach(() => vi.unstubAllGlobals());

const at = (time: string) => Date.parse(time) / 1000;
const ISSUED = '2024-10-10T02:56:00Z';
const MILTON = readFileSync(new URL('testFiles/milton_offshore.txt', import.meta.url), 'utf8');

const zone = (id: string): MarineZone => ({ id, name: id, isOffshore: true, area: [] });

function headlinesOf(zoneId: string): string[] | undefined {
  return readForecast(MILTON, at(ISSUED)).find((forecast) => forecast.zoneId === zoneId)?.headlines;
}

it('reads the headlines of each zone, and when the text runs out', () => {
  expect(headlinesOf('AMZ063')).toEqual(['HURRICANE WARNING']);
  expect(headlinesOf('AMZ066')).toEqual(['TROPICAL STORM WARNING', 'GALE WARNING']);
  expect(headlinesOf('AMZ074')).toEqual([]);
  expect(readForecast(MILTON, at(ISSUED))[1]?.expiresUnixS).toBe(at('2024-10-10T15:00Z'));
});

it('finds the end of a text in the next month', () => {
  const [forecast] = readForecast('AMZ066-010330-\nAtlantic-\n$$', at('2026-12-31T21:00Z'));
  expect(forecast?.expiresUnixS).toBe(at('2027-01-01T03:30Z'));
});

it('reads a headline over two lines and one with a time', () => {
  const text =
    'PKZ351-311530-\n...GALE WARNING TONIGHT...\n\n...STORM FORCE WINDS POSSIBLE\nSAT NIGHT...\n\n.TONIGHT...NE wind 20 to\n35 kt.\n\n$$';
  expect(readForecast(text, at('2026-12-31T00:00Z'))[0]?.headlines).toEqual([
    'GALE WARNING TONIGHT',
    'STORM FORCE WINDS POSSIBLE SAT NIGHT',
  ]);
});

it.each([
  ['GALE WARNING IN EFFECT', ['GALE WARNING IN EFFECT']],
  ['HURRICANE WATCH IN EFFECT', ['HURRICANE WATCH IN EFFECT']],
  ['GALE FORCE WINDS POSSIBLE SAT', ['GALE FORCE WINDS POSSIBLE SAT']],
  [
    '...FREEZING SPRAY ADVISORY...\n..Hurricane Force Wind Warning..',
    ['FREEZING SPRAY ADVISORY', 'Hurricane Force Wind Warning'],
  ],
])('reports a headline in an unknown layout: %s', async (lines, headlines) => {
  const productText = `AMZ063-101500-\nZone-\n\n${lines}\n\n.TODAY...W winds 35 kt.\n\n$$`;
  expect(readForecast(productText, at(ISSUED))[0]?.headlines).toEqual(headlines);
  vi.stubGlobal('fetch', () =>
    Promise.resolve(Response.json({ productText, issuanceTime: ISSUED })),
  );
  const { gaps } = await loadOffshoreWarnings([zone('AMZ063')], at(ISSUED));
  expect(gaps).toEqual([{ reason: expect.stringContaining('unknown layout') as string }]);
});

it('knows the layout of a real forecast', () => {
  expect(readForecast(MILTON, at(ISSUED)).some(({ isLayoutKnown }) => !isLayoutKnown)).toBe(false);
});

it('does not trust a forecast that does not say when it was written', async () => {
  vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ productText: MILTON })));
  const { gaps } = await loadOffshoreWarnings([zone('AMZ063')], at(ISSUED));
  expect(gaps).toMatchObject([{ reason: 'The offshore forecast for AMZ063 could not be loaded.' }]);
});

it('names the zones whose forecast is missing or out of date', async () => {
  vi.stubGlobal('fetch', (url: string) =>
    Promise.resolve(
      url.includes('/NT5/')
        ? Response.json({ productText: MILTON, issuanceTime: ISSUED })
        : new Response(null, { status: 404 }),
    ),
  );
  const zones = [zone('AMZ063'), zone('AMZ040')];
  const fresh = await loadOffshoreWarnings(zones, at('2024-10-10T04:00Z'));
  expect(fresh.warnings).toEqual([
    {
      kind: 'Hurricane Warning',
      zoneIds: ['AMZ063'],
      fromUnixS: at(ISSUED),
      untilUnixS: null,
      text: 'Hurricane warning',
    },
  ]);
  expect(fresh.gaps).toEqual([
    { reason: 'The offshore forecast for AMZ040 could not be loaded.', isOutage: true },
  ]);
  const old = await loadOffshoreWarnings([zone('AMZ063')], at('2024-10-10T16:00Z'));
  expect(old.warnings).toHaveLength(1);
  expect(old.gaps).toEqual([{ reason: 'The offshore forecast for AMZ063 is out of date.' }]);
});
