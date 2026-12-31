/** Official warnings, storms and thunderstorm risk for a route. */

import { distanceToAreaNm, sampleRoute, type RoutePoint } from '../geometry';
import { boxAround } from '../passageArea';
import {
  checked,
  messageOf,
  nothingChecked,
  stretchesWhere,
  type Checked,
  type Gap,
} from './checked';
import { loadMarineAlerts, type IssuedWarning } from './marineAlerts';
import { loadZoneMap, zoneUrl, type MarineZone } from './marineZones';
import { loadOffshoreWarnings } from './offshoreForecast';
import { loadStorms, type Storm } from './storms';
import { loadThunderstormChances, type ThunderstormChance } from './thunderstorms';

export interface RouteWarnings {
  marine: Checked<MarineWarning>;
  storms: Checked<Storm>;
  thunderstorms: Checked<ThunderstormChance>;
}

/** An official warning, advisory or statement in the water the route goes through. */
export interface MarineWarning {
  kind: string;
  /** Only those the route comes near. Empty if just the warning's own area is near. */
  zones: Pick<MarineZone, 'id' | 'name'>[];
  /** For an offshore warning this is when it was written. The text may name a later day. */
  fromUnixS: number;
  /** Null if the warning gives no end. */
  untilUnixS: number | null;
  text: string;
  /** The forecast for one of its zones, for a person to read. */
  url: string;
  /** The first and last time the route is in this water or near it. */
  boatThere: { fromUnixS: number; untilUnixS: number };
  /** Whether it can be in force while the boat is there. True if the end is not known. */
  meetsBoat: boolean;
}

/** An hour of sailing. The boat may leave the route, and a warning does not end at a line. */
const NEAR_ROUTE_NM = 10;
/** Small next to the distance above, so no zone is passed over. */
const SAMPLE_EVERY_NM = 2;
/** Zones leave out harbors and rivers, and their simplified edges are not exact. */
const ZONE_GAP_NM = 3;
/** On 2026-12-31 no warning in the feed began more than 44 hours after it was sent. */
const WARNINGS_REACH_HOURS = 48;
const SECONDS_PER_HOUR = 3600;

const NO_SERVICE =
  'The US weather service gives no warnings for this part of the route. Near another country, look for its own warnings. On the open ocean, read the high seas forecast at ocean.weather.gov.';
const OFFSHORE_ONLY =
  'Offshore, the US weather service warns of gales, storms and hurricanes only. It does not warn of squalls or of wind below gale force here. Near another country, look for its own warnings too.';
const TOO_EARLY =
  'It is too early for warnings on this part of the route. They seldom come out more than two days ahead, so look again before you get there.';

/** Never fails. Whatever could not be loaded is named in the result. */
export async function loadRouteWarnings(
  route: RoutePoint[],
  nowUnixS: number,
): Promise<RouteWarnings> {
  const [marine, storms, thunderstorms] = await Promise.all([
    loadMarineWarnings(route, nowUnixS).catch(nothingChecked),
    loadStorms(route, nowUnixS).catch(nothingChecked),
    loadThunderstormChances(route, nowUnixS).catch(nothingChecked),
  ]);
  return { marine, storms, thunderstorms };
}

async function loadMarineWarnings(
  route: RoutePoint[],
  nowUnixS: number,
): Promise<Checked<MarineWarning>> {
  const alertsLoading = loadMarineAlerts(nowUnixS).catch((error: unknown) => ({
    warnings: [],
    problems: [messageOf(error)],
  }));
  const { zones, allIds } = await loadZoneMap(boxAround(route, NEAR_ROUTE_NM));
  const samples = sampleRoute(route, SAMPLE_EVERY_NM);
  const nearZones = zones.filter((zone) => timeNear(samples, zone) !== null);
  const [alerts, offshore] = await Promise.all([
    alertsLoading,
    loadOffshoreWarnings(nearZones, nowUnixS),
  ]);
  const warnings = [...alerts.warnings, ...offshore.warnings].flatMap(
    (warning) => placeOnRoute(warning, samples, nearZones) ?? [],
  );
  const problems = [
    ...alerts.problems,
    ...findUnplaced(alerts.warnings, allIds),
    ...offshore.problems,
  ];
  return checked(warnings, [
    ...problems.map((reason) => ({ reason })),
    ...findUncovered(samples, nearZones),
    ...stretchesWhere(
      samples,
      ({ timeUnixS }) => timeUnixS > nowUnixS + WARNINGS_REACH_HOURS * SECONDS_PER_HOUR,
    ).map((stretch) => ({ reason: TOO_EARLY, stretch })),
  ]);
}

/** Null if the route does not come near the warning. */
function placeOnRoute(
  warning: IssuedWarning,
  samples: RoutePoint[],
  nearZones: MarineZone[],
): MarineWarning | null {
  const zones = nearZones.filter(({ id }) => warning.zoneIds.includes(id));
  const areas = warning.area ? [{ area: warning.area }] : zones;
  const times = areas.flatMap((area) => timeNear(samples, area) ?? []);
  if (times.length === 0) return null;
  const boatThere = {
    fromUnixS: Math.min(...times.map(({ fromUnixS }) => fromUnixS)),
    untilUnixS: Math.max(...times.map(({ untilUnixS }) => untilUnixS)),
  };
  const { kind, fromUnixS, untilUnixS, text } = warning;
  return {
    kind,
    zones: zones.map(({ id, name }) => ({ id, name })),
    fromUnixS,
    untilUnixS,
    text,
    url: zoneUrl(zones[0]?.id ?? warning.zoneIds[0] ?? ''),
    boatThere,
    meetsBoat: fromUnixS <= boatThere.untilUnixS && (untilUnixS ?? Infinity) >= boatThere.fromUnixS,
  };
}

/** A sentence about warnings that could be anywhere, also on the route. */
function findUnplaced(warnings: IssuedWarning[], allIds: Set<string>): string[] {
  const ids = warnings
    .filter(({ area }) => !area)
    .flatMap(({ zoneIds }) => zoneIds.filter((id) => !allIds.has(id)));
  if (ids.length === 0) return [];
  return [
    `There are warnings for zones that are not on the zone map: ${[...new Set(ids)].join(', ')}. They may be on this route. See www.weather.gov/marine.`,
  ];
}

function timeNear(samples: RoutePoint[], { area }: Pick<MarineZone, 'area'>) {
  const near = samples.filter((sample) => distanceToAreaNm(sample, area) <= NEAR_ROUTE_NM);
  const [first, last] = [near[0], near.at(-1)];
  return first && last ? { fromUnixS: first.timeUnixS, untilUnixS: last.timeUnixS } : null;
}

function findUncovered(samples: RoutePoint[], zones: MarineZone[]): Gap[] {
  const coverage = samples.map((sample) => {
    const here = zones.filter(({ area }) => distanceToAreaNm(sample, area) <= ZONE_GAP_NM);
    if (here.length === 0) return NO_SERVICE;
    return here.every(({ isOffshore }) => isOffshore) ? OFFSHORE_ONLY : null;
  });
  return [NO_SERVICE, OFFSHORE_ONLY].flatMap((reason) =>
    stretchesWhere(samples, (_, i) => coverage[i] === reason).map((stretch) => ({
      reason,
      stretch,
    })),
  );
}
