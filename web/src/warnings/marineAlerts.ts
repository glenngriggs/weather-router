/** Warnings, advisories and statements from the alerts feed of the National Weather Service. */

import type { Feature, Geometry } from 'geojson';
import { fetchJson } from '../fetchJson';
import { areaOf, type Area } from '../geometry';
import type { Gap } from './checked';

/** A warning before it is known whether it matters to the route. */
export interface IssuedWarning {
  /** As the weather service writes it, such as "Gale Warning". */
  kind: string;
  zoneIds: string[];
  /** Set if the warning is for a smaller area than its zones, such as one squall. */
  area?: Area;
  fromUnixS: number;
  /** Null if no end is given. */
  untilUnixS: number | null;
  text: string;
}

interface AlertProperties {
  event?: string;
  status?: string;
  description: string;
  geocode: { UGC?: string[] };
  effective: string;
  onset: string | null;
  expires: string;
  ends: string | null;
  parameters: { VTEC?: string[] };
}

const ALERTS_URL = 'https://api.weather.gov/alerts/active?region_type=marine';
const LONGEST_TEXT = 300;
/** All other values that the format allows. Source: CAP 1.2 of OASIS, section 3.2.1. */
const NOT_REAL = ['Exercise', 'System', 'Test', 'Draft'];
/**
 * The feed gets a new time about every 2 minutes, also without a new warning. Watched once a
 * minute for 10 minutes on 2026-12-31, its time was never more than 3 minutes old. An hour
 * leaves room for a slow server and a clock that is a little fast.
 */
const OLD_FEED_HOURS = 1;
/** 5 minutes, for a clock that is a little slow. */
const EARLY_FEED_HOURS = 5 / 60;
const SECONDS_PER_HOUR = 3600;

const NOT_FROM_NOW =
  'By the clock of this device, the list of marine warnings is not from now. The list may be out of date, or the clock may be wrong. See www.weather.gov/marine.';
const EMPTY =
  'The list of marine warnings came empty. There is always one somewhere in the country, so something is wrong with the list. See www.weather.gov/marine.';
const UNKNOWN_LAYOUT =
  'A marine warning has an unknown layout, so one may be missing here. See www.weather.gov/marine.';

/** All warnings of the country, and whatever keeps the list from being whole. */
export async function loadMarineAlerts(
  nowUnixS: number,
): Promise<{ warnings: IssuedWarning[]; gaps: Gap[] }> {
  const feed = (await fetchJson(ALERTS_URL, 'The list of marine warnings')) as {
    updated: string;
    features?: Feature<Geometry | null, AlertProperties>[];
  };
  if (!feed.features) throw new Error('The list of marine warnings has an unknown layout.');
  const warnings: IssuedWarning[] = [];
  let isLayoutKnown = true;
  for (const alert of feed.features) {
    const { status = '' } = alert.properties;
    if (NOT_REAL.includes(status)) continue;
    if (status !== 'Actual') isLayoutKnown = false;
    try {
      warnings.push(readAlert(alert));
    } catch {
      isLayoutKnown = false;
    }
  }
  const ageHours = (nowUnixS - Date.parse(feed.updated) / 1000) / SECONDS_PER_HOUR;
  // Without a time the age is not a number, and that is not from now either.
  const isFromNow = ageHours >= -EARLY_FEED_HOURS && ageHours <= OLD_FEED_HOURS;
  // A query that matches nothing also gets a new time. In June and July 2026,
  // small craft advisories alone were out for 34 zones or more at every full hour.
  // Source: https://mesonet.agron.iastate.edu/request/gis/watchwarn.phtml
  const isEmpty = warnings.length === 0 && isLayoutKnown;
  return {
    warnings,
    gaps: [
      ...(isLayoutKnown ? [] : [{ reason: UNKNOWN_LAYOUT, isOutage: true }]),
      ...(isFromNow ? [] : [{ reason: NOT_FROM_NOW }]),
      ...(isEmpty ? [{ reason: EMPTY, isOutage: true }] : []),
    ],
  };
}

function readAlert({
  geometry,
  properties,
}: Feature<Geometry | null, AlertProperties>): IssuedWarning {
  const { event, geocode, onset, effective, description } = properties;
  if (!event || !geocode.UGC?.length) throw new Error('A marine warning has no kind or no zone.');
  return {
    kind: event,
    zoneIds: geocode.UGC,
    ...(geometry && { area: areaOf(geometry) }),
    fromUnixS: readTime(onset ?? effective),
    untilUnixS: readEnd(properties),
    text: shortText(description),
  };
}

/**
 * `expires` is when the message runs out, not the weather. Only for statements, which have no
 * VTEC code, is it the same. A warning with the code but without an end holds until further
 * notice.
 */
function readEnd({ ends, expires, parameters }: AlertProperties): number | null {
  if (ends !== null) return readTime(ends);
  return parameters.VTEC ? null : readTime(expires);
}

function readTime(text: string): number {
  const unixS = Date.parse(text) / 1000;
  if (Number.isNaN(unixS)) throw new Error(`A marine warning has the unknown time ${text}.`);
  return unixS;
}

/**
 * Most warnings say in one paragraph what is coming. Those from Alaska carry the forecast
 * instead, whose lines start with a dot.
 */
function shortText(description: string): string {
  const what = /(?:WHAT|HAZARD)\.\.\.(.*?)(?:\n\n|$)/s.exec(description)?.[1];
  const forecast = /^\..*/ms.exec(description)?.[0];
  const text = (what ?? forecast ?? description).replace(/\s+/g, ' ').trim();
  if (text.length <= LONGEST_TEXT) return text;
  return `${text.slice(0, text.lastIndexOf(' ', LONGEST_TEXT))} ...`;
}
