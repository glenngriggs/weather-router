/** Active hurricanes and tropical storms from the National Hurricane Center (NHC). */

import type { Feature, Geometry } from 'geojson';
import { fetchJson } from '../fetchJson';
import { areaOf, hullAround, type Ring, type RoutePoint } from '../geometry';
import { distanceNm, normalizeLonDeg, type Position } from '../position';
import { checked, inTime, messageOf, stretchesWhere, type Checked, type Gap } from './checked';
import { queryLayer } from './mapService';
import { takeSamples, type Sample, type Whereabouts } from './samples';
import { nextUtcTime } from './utcTime';

export interface Storm {
  /** Such as "Hurricane Milton". */
  name: string;
  advisory: string;
  issuedUnixS: number;
  /** The first point is where the storm was when the advisory came out. */
  track: StormPoint[];
  /** Where the center may go. Wind reaches outside it. */
  cone: Ring[];
  windAreas: WindArea[];
  /** Areas to keep out of, for the whole passage. They overlap. */
  closedAreas: Position[][];
}

export interface StormPoint extends RoutePoint {
  /** Hours after the measurements that the forecast starts from. */
  forecastHour: number;
  /** Such as "Hurricane" or "Tropical Storm". */
  kind: string;
  windKn: number;
  gustKn: number;
}

/** Where the wind can be this strong at one time. */
export interface WindArea {
  windKn: number;
  /** As in the track. Not a number if the map does not give it. */
  forecastHour: number;
  timeUnixS: number;
  ring: Ring;
}

interface PointProperties {
  stormname: string;
  basin: string;
  stormnum: number;
  advisnum: string;
  advdate: string;
  validtime: string;
  tau: number | null;
  tcdvlp: string;
  maxwind: number;
  gust: number;
}

interface ConeProperties {
  basin: string;
  stormnum: number;
}

interface WindProperties {
  basin: string;
  stormnum: number;
  /** Knots. */
  radii: number | string;
  validtime: string;
  tau: number | null;
}

interface Advisory {
  storm: string;
  /** Set if the center has stopped writing about the storm, so that it leaves the map. */
  ended: EndedStorm | null;
}

interface EndedStorm {
  name: string;
  /** The highest now or later. */
  windKn: number;
  /** Where it is, and where it goes. */
  places: Position[];
}

const STORM_MAP = 'tropical/rest/services/tropical/NHC_tropical_weather_summary/MapServer/';
const POINT_LAYER = 5;
const CONE_LAYER = 7;
const WIND_LAYER = 15;
/** The storm advisories as text. Used to notice if the map service has fallen behind. */
const ADVISORIES = 'https://api.weather.gov/products/';
/** The storms on the map must not wait for it. A new route waits 10 seconds for the storms. */
const LONGEST_ADVISORY_WAIT_MS = 8_000;
/** The same words in all 18 last advisories found in IEM's archive, from 2023 to 2026. */
const LAST_ADVISORY = /THIS IS THE LAST FORECAST\/ ?ADVISORY ISSUED BY/;
/** The storm goes on, and the other hurricane center writes about it from now on. */
const HANDED_OVER = /ADVISORIES ISSUED BY THE (?:CENTRAL PACIFIC|NATIONAL) HURRICANE CENTER/;
/**
 * This center writes about what is left of a storm on land. NHC made no map files for its
 * advisories on Beryl and Helene in 2024.
 */
const RAIN_ON_LAND = 'NWS WEATHER PREDICTION CENTER';
/** Less than a mile. The outlines have hundreds of corners more than they need. */
const SHAPE_OPTIONS = { maxAllowableOffset: '0.01', geometryPrecision: '3' };
/** The lowest wind NHC draws, and the start of gale force. */
const GALE_KN = 34;
/** Advisories come every 6 hours. */
const LATE_ADVISORY_HOURS = 9;
/**
 * Up to here every storm with gales must have their area on the map. For days 4 and 5 NHC writes
 * that it forecasts them too, but its files for Dora in 2023 had none, at 45 kn on day 4.
 * Source: https://www.nhc.noaa.gov/aboutnhcprod.shtml, seen on 2026-12-31.
 */
const WIND_AREA_HOURS = 72;
/**
 * Gales reached this far from the center of Typhoon Tip in 1979, the widest storm on record.
 * Source: https://www.aoml.noaa.gov/hrd/tcfaq/E5.html
 */
const WIDEST_STORM_NM = 600;
const STEPS = { routeNm: 10, areaNm: 7 };
const SECONDS_PER_HOUR = 3600;

const NOT_COVERED =
  'The US hurricane centers cover the Atlantic and the Pacific east of 180 degrees, north of the equator. This route goes further or comes near that edge, so look for storm warnings from another weather service too.';
const NO_FORECAST_HOURS =
  'The storm map gives no forecast hours, so its tracks and wind areas cannot be compared. See www.nhc.noaa.gov.';
const NOT_ON_MAP =
  'There is a new hurricane advisory for a storm that is not on the storm map. See www.nhc.noaa.gov.';

/** All active storms, also those far from the route. */
export async function loadStorms(where: Whereabouts, nowUnixS: number): Promise<Checked<Storm>> {
  const what = 'The map of hurricanes and tropical storms';
  const oldestAllowedUnixS = nowUnixS - LATE_ADVISORY_HOURS * SECONDS_PER_HOUR;
  const [points, cones, winds, advisories] = await Promise.all([
    queryLayer<PointProperties>(`${STORM_MAP}${POINT_LAYER}`, what),
    queryLayer<ConeProperties>(`${STORM_MAP}${CONE_LAYER}`, what, SHAPE_OPTIONS),
    queryLayer<WindProperties>(`${STORM_MAP}${WIND_LAYER}`, what, SHAPE_OPTIONS),
    inTime(
      loadNewestAdvisories(oldestAllowedUnixS),
      LONGEST_ADVISORY_WAIT_MS,
      'The list of hurricane advisories',
    ).then(
      (newest) => ({ newest, gaps: [] }),
      (error: unknown) => ({ newest: [], gaps: [{ reason: messageOf(error) }] }),
    ),
  ]);
  const samples = takeSamples(where, STEPS);
  const storms: Storm[] = [];
  const gaps: Gap[] = [...advisories.gaps];
  const keys = new Set([...points, ...cones, ...winds].map(stormKey));
  for (const key of keys) {
    const isSame = (feature: Feature<Geometry, ConeProperties>) => stormKey(feature) === key;
    try {
      const storm = readStorm(points.filter(isSame), cones.filter(isSame), winds.filter(isSame));
      storms.push(storm);
      gaps.push(...findGaps(storm, samples, oldestAllowedUnixS));
    } catch (error) {
      gaps.push({ reason: messageOf(error), isOutage: true });
    }
  }
  const notOnMap = advisories.newest.filter(({ storm }) => !keys.has(storm));
  if (notOnMap.some(({ ended }) => !ended)) gaps.push({ reason: NOT_ON_MAP });
  for (const { ended } of notOnMap) {
    if (ended && isGale(ended.windKn) && isNear(ended, samples)) {
      gaps.push({
        reason: `The hurricane center has stopped its advisories for ${ended.name}, which still had wind of up to ${ended.windKn} kn. Read the high seas forecast at ocean.weather.gov.`,
      });
    }
  }
  if (
    samples.some(
      (place) =>
        place.latDeg < 0 ||
        place.lonDeg > 0 ||
        distanceNm(place, { ...place, lonDeg: 180 }) < WIDEST_STORM_NM,
    )
  ) {
    gaps.push({ reason: NOT_COVERED });
  }
  return checked(storms, gaps);
}

/**
 * The newest advisory of each storm since then. Known limit: a storm that is still strong when
 * its advisories stop is noticed for as long as its last one counts as new. After that, nothing
 * read here shows it any more.
 */
async function loadNewestAdvisories(sinceUnixS: number): Promise<Advisory[]> {
  const list = (await fetchJson(`${ADVISORIES}types/TCM`, 'The list of hurricane advisories')) as {
    '@graph': { id: string; issuanceTime: string }[];
  };
  const recent = list['@graph']
    // An advisory without a time counts as new.
    .filter(({ issuanceTime }) => !(Date.parse(issuanceTime) / 1000 < sinceUnixS))
    .toSorted((a, b) => a.issuanceTime.localeCompare(b.issuanceTime));
  const advisories = await Promise.all(recent.map(({ id }) => loadAdvisory(id)));
  // Later ones replace those before them.
  return [...new Map(advisories.map((advisory) => [advisory.storm, advisory])).values()];
}

async function loadAdvisory(id: string): Promise<Advisory> {
  const { productText } = (await fetchJson(`${ADVISORIES}${id}`, 'A new hurricane advisory')) as {
    productText: string;
  };
  const text = productText.replace(/\s+/g, ' ');
  // Such as AL142024: the basin, the number of the storm and the year.
  const [, basin, number] = /\b([A-Z]{2})(\d\d)\d{4}\b/.exec(text) ?? [];
  if (!basin) throw new Error('A new hurricane advisory does not say which storm it is for.');
  const hasEnded =
    text.includes(RAIN_ON_LAND) || (LAST_ADVISORY.test(text) && !HANDED_OVER.test(text));
  return {
    storm: `${basin.toLowerCase()}${Number(number)}`,
    ended: hasEnded ? readEndedStorm(text) : null,
  };
}

/** Null if something cannot be read. Then the storm counts as one that is missing on the map. */
function readEndedStorm(text: string): EndedStorm | null {
  const name = /([A-Z-]+) FORECAST\/ADVISORY NUMBER/.exec(text)?.[1];
  const hasStart =
    /CENTER LOCATED NEAR [\d.]+[NS] [\d.]+[EW]/.test(text) &&
    /MAX SUSTAINED WINDS \d+ KT/.test(text);
  if (!name || !hasStart) return null;
  // Such as "NEAR 39.0N 60.5W" for now and "VALID 01/0000Z 43.5N 55.2W" for later.
  const places = text.matchAll(/(?:NEAR|VALID \S+) ([\d.]+)([NS]) ([\d.]+)([EW])/g);
  const winds = text.matchAll(/MAX (?:SUSTAINED WINDS|WIND) (\d+) KT/g);
  return {
    name: name.charAt(0) + name.slice(1).toLowerCase(),
    windKn: Math.max(...[...winds].map(([, windKn]) => Number(windKn))),
    places: [...places].map(([, lat, northSouth, lon, eastWest]) => ({
      latDeg: Number(lat) * (northSouth === 'S' ? -1 : 1),
      lonDeg: Number(lon) * (eastWest === 'W' ? -1 : 1),
    })),
  };
}

function isNear({ places }: EndedStorm, samples: RoutePoint[]): boolean {
  return samples.some((sample) =>
    places.some((place) => distanceNm(sample, place) < WIDEST_STORM_NM),
  );
}

/** What the map should show of a storm and does not. */
function findGaps(storm: Storm, samples: Sample[], oldestAllowedUnixS: number): Gap[] {
  const { name, issuedUnixS, track, cone, windAreas } = storm;
  const gaps: Gap[] = [];
  if (issuedUnixS < oldestAllowedUnixS) {
    gaps.push({ reason: `The newest forecast for ${name} is out of date.` });
  }
  if (cone.length === 0) {
    gaps.push({
      reason: `The storm map does not show where ${name} may go. See www.nhc.noaa.gov.`,
    });
  }
  // By the forecast hour, because the times can differ. In an advisory between two full ones, the
  // areas are for 3 hours later than the track.
  const isWithoutArea = ({ windKn, forecastHour }: StormPoint) =>
    isGale(windKn) && !galesOf(windAreas).some((gale) => gale.forecastHour === forecastHour);
  if (windAreas.some(({ forecastHour }) => Number.isNaN(forecastHour))) {
    gaps.push({ reason: NO_FORECAST_HOURS });
  } else if (track.some((point) => point.forecastHour <= WIND_AREA_HOURS && isWithoutArea(point))) {
    gaps.push({
      reason: `The storm map does not show how far the strong wind of ${name} reaches. See www.nhc.noaa.gov.`,
    });
  }
  const firstWithout = track.findIndex(
    (point) => point.forecastHour > WIND_AREA_HOURS && isWithoutArea(point),
  );
  const lastPoint = track.at(-1);
  // From the last hour that is known, or from the end of the forecast.
  const lastKnown =
    firstWithout > 0 ? track[firstWithout - 1] : isGale(lastPoint?.windKn) ? lastPoint : undefined;
  if (lastKnown) {
    const reason = `By this part of the route it is not known how far the strong wind of ${name} reaches. The forecast shows at most where its center may go, and strong wind reaches well outside that.`;
    const isLater = ({ untilUnixS }: Sample) => untilUnixS > lastKnown.timeUnixS;
    gaps.push(...stretchesWhere(samples, isLater).map((stretch) => ({ reason, stretch })));
  }
  return gaps;
}

/** The basin is in capitals in some layers only. */
function stormKey({ properties }: Feature<Geometry, ConeProperties>): string {
  return `${properties.basin.toLowerCase()}${properties.stormnum}`;
}

function readStorm(
  points: Feature<Geometry, PointProperties>[],
  cones: Feature<Geometry, ConeProperties>[],
  winds: Feature<Geometry, WindProperties>[],
): Storm {
  const track = points
    .map(({ geometry, properties }) => readPoint(geometry, properties))
    .toSorted((a, b) => a.forecastHour - b.forecastHour);
  if (track.some(({ forecastHour }) => Number.isNaN(forecastHour))) {
    throw new Error(NO_FORECAST_HOURS);
  }
  const now = points.find(({ properties }) => readHour(properties.tau) === 0)?.properties;
  if (!now) throw new Error('A storm on the storm map has no position. See www.nhc.noaa.gov.');
  const cone = cones.flatMap(({ geometry }) => areaOf(geometry));
  const windAreas = winds
    .flatMap(({ geometry, properties }) =>
      areaOf(geometry).map((ring) => ({
        windKn: Number(properties.radii),
        forecastHour: readHour(properties.tau),
        timeUnixS: readUtcTime(properties.validtime),
        ring,
      })),
    )
    .toSorted((a, b) => a.timeUnixS - b.timeUnixS);
  return {
    name: now.stormname,
    advisory: now.advisnum,
    issuedUnixS: readAdvisoryTime(now.advdate),
    track,
    cone,
    windAreas,
    closedAreas: [...cone, ...galePath(windAreas)].map((ring) =>
      ring.map(([lonDeg, latDeg]) => ({ lonDeg, latDeg })),
    ),
  };
}

/** The position comes from the shape, because the table has whole degrees only. */
function readPoint(geometry: Geometry, properties: PointProperties): StormPoint {
  if (geometry.type !== 'Point') throw new Error('The storm map has an unknown layout.');
  const [lonDeg = NaN, latDeg = NaN] = geometry.coordinates;
  const issuedUnixS = readAdvisoryTime(properties.advdate);
  const forecastHour = readHour(properties.tau);
  return {
    forecastHour,
    latDeg,
    lonDeg: normalizeLonDeg(lonDeg),
    // At hour 0 the table has the time of the last measurements, 3 hours before this position.
    timeUnixS: forecastHour === 0 ? issuedUnixS : readDayTime(properties.validtime, issuedUnixS),
    kind: properties.tcdvlp,
    windKn: properties.maxwind,
    gustKn: properties.gust,
  };
}

/** Not `Number`, which makes 0 of null. */
function readHour(tau: number | null): number {
  return parseFloat(String(tau));
}

/** What gale force wind sweeps over from each forecast hour to the next. */
function galePath(windAreas: WindArea[]): Ring[] {
  const gales = galesOf(windAreas);
  // One hour can have two rings, one on each side of the date line.
  const cornersByHour = [...new Set(gales.map(({ timeUnixS }) => timeUnixS))].map((time) =>
    gales.filter(({ timeUnixS }) => timeUnixS === time).flatMap(({ ring }) => ring),
  );
  if (cornersByHour.length === 1) return cornersByHour.map(hullAround);
  return cornersByHour
    .slice(1)
    .map((corners, i) => hullAround([...(cornersByHour[i] ?? []), ...corners]));
}

function galesOf(windAreas: WindArea[]): WindArea[] {
  return windAreas.filter(({ windKn }) => windKn === GALE_KN);
}

/** A speed that is missing or cannot be read counts as strong. */
function isGale(windKn: number | undefined): boolean {
  return windKn === undefined || !(windKn < GALE_KN);
}

/** Hours from UTC of the time zones in advisories. CVT is Cape Verde. */
const ZONE_HOURS: Record<string, number> = {
  UTC: 0,
  GMT: 0,
  CVT: -1,
  AST: -4,
  EDT: -4,
  EST: -5,
  CDT: -5,
  CST: -6,
  MDT: -6,
  MST: -7,
  PDT: -7,
  PST: -8,
  HST: -10,
};

/** Such as "1100 PM EDT Wed Oct 09 2024". */
export function readAdvisoryTime(text: string): number {
  const [, hour, minute, half, zone = '', date = ''] =
    /^(\d{1,2})(\d\d) (AM|PM) (\w+) \w+ (\w+ \d+ \d+)$/.exec(text) ?? [];
  const midnightUtcMs = Date.parse(`${date} UTC`);
  const zoneHours = ZONE_HOURS[zone];
  if (Number.isNaN(midnightUtcMs) || zoneHours === undefined) throw unknownTime(text);
  const hours = (Number(hour) % 12) + (half === 'PM' ? 12 : 0) - zoneHours;
  return midnightUtcMs / 1000 + hours * SECONDS_PER_HOUR + Number(minute) * 60;
}

/** Such as "10/1200", the day of the month and the time in UTC. */
function readDayTime(text: string, afterUnixS: number): number {
  const [, day, hour, minute] = /^(\d\d)\/(\d\d)(\d\d)$/.exec(text) ?? [];
  if (day === undefined) throw unknownTime(text);
  return nextUtcTime(afterUnixS, Number(day), Number(hour), Number(minute));
}

/** Such as "2024101012". */
function readUtcTime(text: string): number {
  const time = text.replace(/^(\d{4})(\d\d)(\d\d)(\d\d)$/, '$1-$2-$3T$4:00:00Z');
  const unixS = Date.parse(time) / 1000;
  if (Number.isNaN(unixS)) throw unknownTime(text);
  return unixS;
}

function unknownTime(text: string): Error {
  return new Error(`The storm map has the unknown time "${text}". See www.nhc.noaa.gov.`);
}
