/** Official warnings, storms and thunderstorm risk for a route. */

import { distanceToAreaNm } from '../geometry';
import { boxAround } from '../passageArea';
import {
  checked,
  inTime,
  messageOf,
  nothingChecked,
  stretchesWhere,
  withOlder,
  type Checked,
  type Gap,
  type LookedUp,
} from './checked';
import { loadMarineAlerts, type IssuedWarning } from './marineAlerts';
import { loadZoneMap, zoneUrl, type MarineZone } from './marineZones';
import { loadOffshoreWarnings } from './offshoreForecast';
import { takeSamples, type Sample, type Whereabouts } from './samples';
import { loadStorms, type Storm } from './storms';
import { loadThunderstormChances, type ThunderstormChance } from './thunderstorms';

/** Each part is null until it has answered. */
export interface RouteWarnings {
  /** From the list of warnings that are in force. */
  marine: LookedUp<MarineWarning> | null;
  /** From the offshore forecasts, because the list leaves these out. */
  offshore: LookedUp<MarineWarning> | null;
  storms: LookedUp<Storm> | null;
  thunderstorms: LookedUp<ThunderstormChance> | null;
}

type FoundIn<Name extends keyof RouteWarnings> =
  NonNullable<RouteWarnings[Name]> extends LookedUp<infer One> ? One : never;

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
const STEPS = { routeNm: 2, areaNm: 4 };
/** Zones leave out harbors and rivers, and their simplified edges are not exact. */
const ZONE_GAP_NM = 3;
/** On 2026-12-31 no warning in the feed began more than 44 hours after it was sent. */
const WARNINGS_REACH_HOURS = 48;
const SECONDS_PER_HOUR = 3600;
/**
 * After this a part counts as not checked. NOAA's servers now and then leave one request without
 * an answer. fetchJson gives that up after 20 seconds, and this leaves time for a second try.
 */
const LONGEST_WAIT_MS = 45_000;

const NO_SERVICE =
  'The US weather service gives no warnings for this part of the route. Near another country, look for its own warnings. On the open ocean, read the high seas forecast at ocean.weather.gov.';
const OFFSHORE_ONLY =
  'Offshore, the US weather service warns of gales, storms and hurricanes only. It does not warn of squalls or of wind below gale force here. Near another country, look for its own warnings too.';
const TOO_EARLY =
  'It is too early for warnings on this part of the route. They seldom come out more than two days ahead, so look again before you get there.';

const NOT_LOOKED_UP: RouteWarnings = {
  marine: null,
  offshore: null,
  storms: null,
  thunderstorms: null,
};

/** The places where the boat can be, and the warning zones that it comes near. */
interface NearZones {
  samples: Sample[];
  zones: MarineZone[];
  /** The zones of the whole country. */
  allIds: Set<string>;
}

/** Looks for the warnings of one route or area, as often as it is asked to. */
export class WarningWatch {
  /** When it looked last. */
  startedUnixS = -Infinity;

  #isLooking = false;
  readonly #where: Whereabouts;
  readonly #show: (warnings: RouteWarnings) => void;
  #warnings: RouteWarnings;
  /** The zones change once or twice a year, so one look at their map is enough. */
  #nearZones: Promise<NearZones> | null = null;

  /**
   * `show` is called at once and again for every part that answers, so that a slow server does
   * not hide the warnings of another one. `before` are the warnings of another route in the same
   * waters. They stay until the services have answered for this one, and longer if they do not.
   */
  constructor(
    where: Whereabouts,
    show: (warnings: RouteWarnings) => void,
    before: RouteWarnings | null = null,
  ) {
    this.#where = where;
    this.#show = show;
    this.#warnings = before ? markAsBefore(before) : NOT_LOOKED_UP;
    show(this.#warnings);
  }

  /**
   * Never fails. Whatever could not be loaded is named in its part, and what was found there
   * before stays. Does nothing while the last look is still going on.
   */
  async lookUp(nowUnixS: number): Promise<void> {
    if (this.#isLooking) return;
    this.#isLooking = true;
    this.startedUnixS = nowUnixS;
    const nearZones = this.#findNearZones();
    const where = this.#where;
    await Promise.all([
      this.#load('marine', 'The list of marine warnings', loadMarineWarnings(nearZones, nowUnixS)),
      this.#load('offshore', 'The offshore forecast', loadOffshore(nearZones, nowUnixS)),
      this.#load('storms', 'The storm map', loadStorms(where, nowUnixS), ({ name }) => name),
      this.#load(
        'thunderstorms',
        'The thunderstorm forecast',
        loadThunderstormChances(where, nowUnixS),
      ),
    ]);
    this.#isLooking = false;
  }

  #findNearZones(): Promise<NearZones> {
    this.#nearZones ??= loadNearZones(this.#where).catch((error: unknown) => {
      this.#nearZones = null;
      throw error;
    });
    return this.#nearZones;
  }

  async #load<Name extends keyof RouteWarnings>(
    part: Name,
    what: string,
    loading: Promise<Checked<FoundIn<Name>>>,
    nameOf?: (one: FoundIn<Name>) => string,
  ): Promise<void> {
    const lookedUpUnixS = this.startedUnixS;
    const old = this.#warnings[part] as LookedUp<FoundIn<Name>> | null;
    const put = (fresh: Checked<FoundIn<Name>>) => {
      const found = withOlder({ ...fresh, lookedUpUnixS }, old, nameOf);
      this.#warnings = { ...this.#warnings, [part]: found };
      this.#show(this.#warnings);
    };
    await inTime(loading, LONGEST_WAIT_MS, what).then(put, async (error: unknown) => {
      put(nothingChecked(error));
      // An answer that comes late is still better than none.
      await loading.then(put, () => undefined);
    });
  }
}

function markAsBefore({ marine, offshore, storms, thunderstorms }: RouteWarnings): RouteWarnings {
  const mark = <T>(part: LookedUp<T> | null) => part && { ...part, isOfRouteBefore: true as const };
  return {
    marine: mark(marine),
    offshore: mark(offshore),
    storms: mark(storms),
    thunderstorms: mark(thunderstorms),
  };
}

async function loadNearZones(where: Whereabouts): Promise<NearZones> {
  const samples = takeSamples(where, STEPS);
  const { zones, allIds } = await loadZoneMap(boxAround(samples, NEAR_ROUTE_NM));
  return { samples, zones: zones.filter((zone) => timeNear(samples, zone) !== null), allIds };
}

async function loadOffshore(
  nearZones: Promise<NearZones>,
  nowUnixS: number,
): Promise<Checked<MarineWarning>> {
  const { samples, zones } = await nearZones;
  const { warnings, gaps } = await loadOffshoreWarnings(zones, nowUnixS);
  return checked(
    warnings.flatMap((warning) => placeOnRoute(warning, samples, zones) ?? []),
    gaps,
  );
}

async function loadMarineWarnings(
  nearZones: Promise<NearZones>,
  nowUnixS: number,
): Promise<Checked<MarineWarning>> {
  const alertsLoading = loadMarineAlerts(nowUnixS).catch((error: unknown) => ({
    warnings: [],
    gaps: [{ reason: messageOf(error), isOutage: true }],
  }));
  const { samples, zones, allIds } = await nearZones;
  const alerts = await alertsLoading;
  const warnings = alerts.warnings.flatMap(
    (warning) => placeOnRoute(warning, samples, zones) ?? [],
  );
  return checked(warnings, [
    ...alerts.gaps,
    ...findUnplaced(alerts.warnings, allIds),
    ...findUncovered(samples, zones),
    ...stretchesWhere(
      samples,
      ({ untilUnixS }) => untilUnixS > nowUnixS + WARNINGS_REACH_HOURS * SECONDS_PER_HOUR,
    ).map((stretch) => ({ reason: TOO_EARLY, stretch })),
  ]);
}

/** Null if the route does not come near the warning. */
function placeOnRoute(
  warning: IssuedWarning,
  samples: Sample[],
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

/** Warnings that could be anywhere, also on the route. */
function findUnplaced(warnings: IssuedWarning[], allIds: Set<string>): Gap[] {
  const ids = warnings
    .filter(({ area }) => !area)
    .flatMap(({ zoneIds }) => zoneIds.filter((id) => !allIds.has(id)));
  if (ids.length === 0) return [];
  return [
    {
      reason: `There are warnings for zones that are not on the zone map: ${[...new Set(ids)].join(', ')}. They may be on this route. See www.weather.gov/marine.`,
    },
  ];
}

function timeNear(samples: Sample[], { area }: Pick<MarineZone, 'area'>) {
  const near = samples.filter((sample) => distanceToAreaNm(sample, area) <= NEAR_ROUTE_NM);
  const [first, last] = [near[0], near.at(-1)];
  return first && last ? { fromUnixS: first.timeUnixS, untilUnixS: last.untilUnixS } : null;
}

function findUncovered(samples: Sample[], zones: MarineZone[]): Gap[] {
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
