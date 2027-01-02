/** Official warnings, storms and thunderstorms as text for the logbook. */

import {
  UTC,
  formatClock,
  formatDayTime,
  formatDayTimeZone,
  formatZone,
  isoDay,
} from '../format/times';
import { formatWind } from '../format/units';
import { isInside, sampleRoute } from '../geometry';
import type { Position } from '../position';
import { foundIn, gapsIn, type Gap } from '../warnings/checked';
import type { MarineWarning, RouteWarnings } from '../warnings/routeWarnings';
import type { Whereabouts } from '../warnings/samples';
import type { Storm } from '../warnings/storms';
import type { ThunderstormChance } from '../warnings/thunderstorms';

export interface WarningText {
  title: string;
  text: string;
  url: string | null;
}

export interface WarningTexts {
  /** In force while the boat is there, and all storms. */
  onRoute: WarningText[];
  /** Over before the boat gets there, or only after it has left. */
  atOtherTimes: WarningText[];
  thunderstorms: string;
  /** What nobody looked at, in words. The page has to show all of them. */
  notChecked: string[];
}

/**
 * A Special Marine Warning is for sudden wind of 34 knots or more, or a waterspout. A Severe
 * Thunderstorm Warning is not in here, because it is for land. Around Guam a hurricane is a typhoon.
 * The worst come first.
 */
const STORMS = [/\b(hurricane|typhoon)\b/i, /\bstorm\b/i];
const DANGERS = [...STORMS, /\bgale\b/i, /\bspecial marine\b/i];
/** Small next to the area of any storm. */
const SAMPLE_EVERY_NM = 5;

/** One warning, or several of the same kind that follow each other on the route. */
export interface JoinedWarning extends Pick<MarineWarning, 'kind' | 'boatThere'> {
  places: string[];
}

/** Those in force while the boat is there, in the order of the route. */
export function joinWarnings(marine: MarineWarning[]): JoinedWarning[] {
  const joined: JoinedWarning[] = [];
  const met = marine.filter(({ meetsBoat }) => meetsBoat);
  for (const { kind, zones, boatThere } of met.toSorted(
    (a, b) => a.boatThere.fromUnixS - b.boatThere.fromUnixS,
  )) {
    const names = zones.map(({ name }) => name);
    const open = joined.findLast((one) => one.kind === kind);
    if (open && open.boatThere.untilUnixS >= boatThere.fromUnixS) {
      open.places = [...new Set([...open.places, ...names])];
      open.boatThere.untilUnixS = Math.max(open.boatThere.untilUnixS, boatThere.untilUnixS);
    } else joined.push({ kind, places: names, boatThere: { ...boatThere } });
  }
  return joined;
}

/** The place in the list of dangers. What is not one of them comes after all that are. */
function rankOf(name: string): number {
  const rank = DANGERS.findIndex((danger) => danger.test(name));
  return rank < 0 ? DANGERS.length : rank;
}

/** What belongs at the top of the page, each with the worst first. */
export interface StormDangers {
  /** A storm on the way, and then warnings of a storm or a hurricane. */
  storms: string[];
  /** Warnings of a gale, and special marine warnings. */
  gales: string[];
}

export function describeStormDangers(
  warnings: RouteWarnings,
  where: Whereabouts,
  zone: string,
): StormDangers {
  const area = Array.isArray(where) ? null : where.places;
  const samples =
    Array.isArray(where) && where.length > 0 ? sampleRoute(where, SAMPLE_EVERY_NM) : [];
  const byRank = foundIn(warnings.storms).toSorted((a, b) => rankOf(a.name) - rankOf(b.name));
  const met = byRank.flatMap(({ name, closedAreas }) => {
    if (area?.some((place) => closedAreas.some((closed) => isInside(place, closed)))) {
      return [
        `${name}: part of the area on the chart is where its center or its gales may go. Do not sail there.`,
      ];
    }
    const inside = samples.filter((place) => closedAreas.some((closed) => isInside(place, closed)));
    const [first, last] = [inside[0], inside.at(-1)];
    if (!first || !last) return [];
    const span = formatPeriod({ fromUnixS: first.timeUnixS, untilUnixS: last.timeUnixS }, zone);
    return [
      `${name}: the route goes through the area where its center or its gales may go, ${span}. Do not sail it.`,
    ];
  });
  const inForce = joinWarnings(marineIn(warnings));
  const describe = (rank: number) =>
    inForce
      .filter(({ kind }) => rankOf(kind) === rank)
      .map(({ kind, places, boatThere }) => {
        const where = places.length > 0 ? `: ${places.join('; ')}` : '';
        return `${kind} ${area ? 'in this area' : 'on the route'} ${formatPeriod(boatThere, zone)}${where}.`;
      });
  const lines = DANGERS.map((_, rank) => describe(rank));
  return {
    storms: [...met, ...lines.slice(0, STORMS.length).flat()],
    gales: lines.slice(STORMS.length).flat(),
  };
}

/** The closed areas are those that the route was told to keep out of. */
export function describeWarnings(
  warnings: RouteWarnings,
  { zone, closedAreas, isArea }: { zone: string; closedAreas: Position[][]; isArea: boolean },
): WarningTexts {
  const marine = marineIn(warnings);
  const { storms, thunderstorms } = warnings;
  const notChecked = [warnings.marine, warnings.offshore, storms, thunderstorms].flatMap((part) =>
    part?.state === 'incomplete' ? describeGaps(part.gaps, zone, isArea) : [],
  );
  return {
    onRoute: [
      ...foundIn(storms).map((storm) => describeStorm(storm, closedAreas)),
      ...marine
        .filter(({ meetsBoat }) => meetsBoat)
        .map((one) => describeMarine(one, zone, isArea)),
    ],
    atOtherTimes: marine
      .filter(({ meetsBoat }) => !meetsBoat)
      .map((one) => describeMarine(one, zone, isArea)),
    thunderstorms: describeThunderstorms(foundIn(thunderstorms), zone, isArea),
    // Two parts can fail for the same reason.
    notChecked: [...new Set(notChecked)],
  };
}

/** From the list of warnings and from the offshore forecasts. */
export function marineIn({ marine, offshore }: RouteWarnings): MarineWarning[] {
  return [...foundIn(marine), ...foundIn(offshore)];
}

const PART_NAMES: Record<keyof RouteWarnings, string> = {
  marine: 'marine warnings',
  offshore: 'offshore warnings',
  storms: 'storms',
  thunderstorms: 'the thunderstorm forecast',
};

/** The parts that have not answered for this route yet. Empty if there are none. */
export function describeWaiting(warnings: RouteWarnings): string {
  const names = namePartsWhere(warnings, (part) => part?.isOfRouteBefore ?? part === null);
  return names && `Still loading: ${names}.`;
}

/** When the warnings are from, and which of them are older. Empty if none are there yet. */
export function describeAge(warnings: RouteWarnings, zone: string): string {
  const times = [
    ...new Set(Object.values(warnings).flatMap((part: Part) => part?.lookedUpUnixS ?? [])),
  ];
  const [newest, ...older] = times.toSorted((a, b) => b - a);
  if (newest === undefined) return '';
  return [
    `Looked up ${formatDayTimeZone(newest, zone)}.`,
    ...older.map(
      (time) =>
        `Not looked up again since ${formatDayTimeZone(time, zone)}: ${namePartsWhere(warnings, (part) => part?.lookedUpUnixS === time)}.`,
    ),
  ].join(' ');
}

type Part = RouteWarnings[keyof RouteWarnings];

function listPartsWhere(warnings: RouteWarnings, isMeant: (part: Part) => boolean): string[] {
  return (Object.keys(PART_NAMES) as (keyof RouteWarnings)[])
    .filter((part) => isMeant(warnings[part]))
    .map((part) => PART_NAMES[part]);
}

function namePartsWhere(warnings: RouteWarnings, isMeant: (part: Part) => boolean): string {
  return joinNames(listPartsWhere(warnings, isMeant));
}

/**
 * The parts that were not checked as they should be, such as after an outage. Water where nobody
 * gives warnings, or days that are too far ahead, are no fault, and the logbook names them.
 */
export function listUncheckedParts(warnings: RouteWarnings): string[] {
  return listPartsWhere(
    warnings,
    (part) => part !== null && gapsIn(part).some(({ stretch }) => !stretch),
  );
}

/** Not if there is water where nobody gives warnings, or a day that is too far ahead for them. */
export function coversAll(warnings: RouteWarnings): boolean {
  return Object.values(warnings).every(
    (part: Part) => !part || gapsIn(part).every(({ stretch }) => !stretch),
  );
}

/** "marine warnings, storms and shallow banks" */
export function joinNames(names: string[]): string {
  return [...names.slice(0, -2), names.slice(-2).join(' and ')].join(', ');
}

function describeMarine(warning: MarineWarning, zone: string, isArea: boolean): WarningText {
  const { kind, zones, fromUnixS, untilUnixS, boatThere, text, url } = warning;
  const names = zones.map(({ name }) => name).join('; ');
  const until =
    untilUnixS === null ? ', with no end given' : ` to ${formatDayTimeZone(untilUnixS, zone)}`;
  return {
    title: kind,
    text: [
      `from ${formatDayTime(fromUnixS, zone)}${until}${names ? `, ${names}` : ''}.`,
      `${isArea ? 'The boat can be' : 'The route is'} there ${formatPeriod(boatThere, zone)}.`,
      'From the National Weather Service.',
      text,
    ].join(' '),
    url: url || null,
  };
}

function describeStorm(
  { name, advisory, issuedUnixS, track, closedAreas }: Storm,
  avoided: Position[][],
): WarningText {
  const known = new Set(avoided.map((area) => JSON.stringify(area)));
  const isAvoided = closedAreas.every((area) => known.has(JSON.stringify(area)));
  const strongest = track.reduce((most, { windKn }) => Math.max(most, windKn), 0);
  return {
    title: name,
    text: [
      `Wind up to ${formatWind(strongest)}. Advisory ${advisory} of the hurricane center, ${formatDayTimeZone(issuedUnixS, UTC)}.`,
      closedAreas.length === 0
        ? 'No area is closed for it. Look at its track yourself.'
        : isAvoided
          ? 'The areas where its center and its gales may go are closed for the whole passage.'
          : 'This was worked out without the areas where its center and its gales may go now. Press Route to keep out of them.',
    ].join(' '),
    url: 'https://www.nhc.noaa.gov',
  };
}

/** The highest chance on the way, also if it is low. */
function describeThunderstorms(
  chances: ThunderstormChance[],
  zone: string,
  isArea: boolean,
): string {
  if (chances.length === 0) return '';
  const highest = chances.reduce((most, chance) => (chance.percent > most.percent ? chance : most));
  const chance = Math.round(highest.percent);
  if (chance === 0) return 'Thunderstorms: no chance in the forecast where it was checked.';
  return `Thunderstorms: at most ${chance} percent chance ${isArea ? 'in the area' : 'along the route'}, ${formatPeriod(highest, zone)}. They can come without any warning.`;
}

/** The same reason for several parts of the route becomes one sentence. */
function describeGaps(gaps: Gap[], zone: string, isArea: boolean): string[] {
  const reasons = [...new Set(gaps.map(({ reason }) => reason))];
  return reasons.map((reason) => {
    const parts = gaps
      .filter((gap) => gap.reason === reason)
      .flatMap(({ stretch }) =>
        stretch
          ? [
              formatPeriod(
                { fromUnixS: stretch.from.timeUnixS, untilUnixS: stretch.until.timeUnixS },
                zone,
              ),
            ]
          : [],
      );
    if (isArea && parts.length > 0) return `At least in part of the area: ${reason}`;
    return parts.length === 0 ? reason : `${capital(parts.join(' and '))}: ${reason}`;
  });
}

/** "Sat 23:19 to Sun 01:43 CDT", without the second day if it is the same. */
export function formatPeriod(
  { fromUnixS, untilUnixS }: { fromUnixS: number; untilUnixS: number },
  zone: string,
): string {
  const isSameDay = isoDay(fromUnixS, zone) === isoDay(untilUnixS, zone);
  const until = isSameDay ? formatClock(untilUnixS, zone) : formatDayTime(untilUnixS, zone);
  return `${formatDayTime(fromUnixS, zone)} to ${until} ${formatZone(untilUnixS, zone)}`;
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
