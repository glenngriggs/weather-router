/**
 * Warnings in the offshore text forecasts. Outside Alaska the alerts feed leaves out gales,
 * storms and hurricanes in the offshore zones, without any hint that it does.
 */

import { fetchJson } from '../fetchJson';
import type { Gap } from './checked';
import type { IssuedWarning } from './marineAlerts';
import type { MarineZone } from './marineZones';
import { nextUtcTime } from './utcTime';

/** The forecast for one zone, and the headlines above it. */
export interface ZoneForecast {
  zoneId: string;
  issuedUnixS: number;
  /** When the next forecast is due. */
  expiresUnixS: number;
  headlines: string[];
  /** False if a warning was found where no headline should be. */
  isLayoutKnown: boolean;
}

/**
 * Which forecast texts to read, by the first letters of a zone.
 * Source: all texts from https://api.weather.gov/products/types/OFF/locations on 2026-12-31.
 * Together they hold every offshore zone outside Alaska. Those of Alaska are in the feed.
 */
const FORECASTS_BY_SEA: Record<string, string[]> = {
  AN: ['NT1', 'NT2'],
  AM: ['NT3', 'NT5'],
  GM: ['NT4'],
  PZ: ['PZ5', 'PZ6'],
  PM: ['PZ7', 'PZ8'],
  PH: ['HFO'],
};
const ALASKA = 'PK';
/** Such as "...GALE WARNING...", sometimes over two lines. */
const HEADLINE = /^\.\.\.([^.].*?)\.\.\.\s*$/gms;
/** Found in no forecast outside a headline, in 192 of them from 2024 and 2026. */
const WARNING_WORDS =
  /\b(?:warning|watch)\b|\b(?:gale|storm|hurricane) force winds? (?:possible|expected)\b/i;

/** Warnings for these zones, and a gap for every zone without a current forecast. */
export async function loadOffshoreWarnings(
  zones: MarineZone[],
  nowUnixS: number,
): Promise<{ warnings: IssuedWarning[]; gaps: Gap[] }> {
  const wanted = zones.filter(({ id, isOffshore }) => isOffshore && !id.startsWith(ALASKA));
  const codes = new Set(wanted.flatMap(({ id }) => FORECASTS_BY_SEA[id.slice(0, 2)] ?? []));
  const texts = await Promise.allSettled([...codes].map(loadForecast));
  const forecasts = new Map(
    texts
      .flatMap((text) => (text.status === 'fulfilled' ? text.value : []))
      .map((forecast) => [forecast.zoneId, forecast]),
  );
  const gaps: Gap[] = [];
  const warnings = wanted.flatMap(({ id, name }) => {
    const forecast = forecasts.get(id);
    if (!forecast) {
      gaps.push({
        reason: `The offshore forecast for ${name} could not be loaded.`,
        isOutage: true,
      });
      return [];
    }
    if (forecast.expiresUnixS < nowUnixS) {
      gaps.push({ reason: `The offshore forecast for ${name} is out of date.` });
    }
    if (!forecast.isLayoutKnown) {
      gaps.push({
        reason: `The offshore forecast for ${name} has an unknown layout. Read it yourself too.`,
      });
    }
    return forecast.headlines.map((headline) => toWarning(forecast, headline));
  });
  return { warnings, gaps };
}

async function loadForecast(code: string): Promise<ZoneForecast[]> {
  const product = (await fetchJson(
    `https://api.weather.gov/products/types/OFF/locations/${code}/latest`,
    'The offshore forecast',
  )) as { productText: string; issuanceTime: string };
  const issuedUnixS = Date.parse(product.issuanceTime) / 1000;
  if (Number.isNaN(issuedUnixS)) throw new Error('The offshore forecast has no time.');
  return readForecast(product.productText, issuedUnixS);
}

/** The parts of a forecast end in $$. Each starts with a line such as "AMZ066-311530-". */
export function readForecast(text: string, issuedUnixS: number): ZoneForecast[] {
  return text.split('$$').flatMap((part) => {
    const [, zoneId, day, hour, minute] =
      /^(\w{2}Z\d{3})-(\d\d)(\d\d)(\d\d)-\s*$/m.exec(part) ?? [];
    if (zoneId === undefined) return [];
    const headlines = [...part.matchAll(HEADLINE)].map(([, headline = '']) =>
      headline.replace(/\s+/g, ' '),
    );
    // A warning in a new layout must not pass for no warning.
    const oddLines = part
      .replace(HEADLINE, '')
      .split('\n')
      .filter((line) => WARNING_WORDS.test(line))
      .map((line) => line.replace(/^[.\s]+|[.\s]+$/g, ''));
    const expiresUnixS = nextUtcTime(issuedUnixS, Number(day), Number(hour), Number(minute));
    return [
      {
        zoneId,
        issuedUnixS,
        expiresUnixS,
        headlines: [...headlines, ...oddLines],
        isLayoutKnown: oddLines.length === 0,
      },
    ];
  });
}

/**
 * A headline is "GALE WARNING", sometimes with a time in words behind it, or something like
 * "GALE FORCE WINDS POSSIBLE SAT NIGHT". It gives no end that a program can read.
 */
function toWarning({ zoneId, issuedUnixS }: ZoneForecast, headline: string): IssuedWarning {
  const kind = /^.*?\b(?:WARNING|WATCH)\b/i.exec(headline)?.[0] ?? headline;
  return {
    kind: kind.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase()),
    zoneIds: [zoneId],
    fromUnixS: issuedUnixS,
    untilUnixS: null,
    text: headline.charAt(0) + headline.slice(1).toLowerCase(),
  };
}
