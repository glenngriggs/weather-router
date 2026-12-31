/** The last tack or gybe to a mark: the lines from which the boat can just reach it. */

import type { TrackPoint } from '../engine/engine';
import { distanceNm, normalizeLonDeg, toRadians, type Position } from '../position';

/** The part of a file in boats/data that says how fast the boat is. */
export interface SpeedTable {
  speeds: {
    wind_kn: number;
    angles_deg: number[];
    speeds_kn: number[];
    /** From one angle to another: between them the boat can safely carry no sails. */
    no_sails_deg?: number[][];
  }[];
}

interface BestAngles {
  upwindDeg: number;
  downwindDeg: number;
}

const NM_PER_DEGREE = 60;
/** A line longer than this would be drawn for a wind that will have changed. */
const LONGEST_NM = 10;
/** Of the leg to the mark. */
const LONGEST_SHARE = 0.4;

/**
 * Two lines that end at the mark, for the wind and current when the boat gets there. None if the
 * boat can sail straight to it from the place before.
 */
export function laylinesTo(
  mark: Position,
  from: Position,
  arrival: TrackPoint,
  table: SpeedTable,
): [Position, Position][] {
  const { upwindDeg, downwindDeg } = bestAngles(table, arrival.windKn);
  const offWindDeg = Math.abs(normalizeLonDeg(arrival.windFromDeg - bearingDeg(from, mark)));
  const angleDeg =
    offWindDeg < upwindDeg ? upwindDeg : offWindDeg > downwindDeg ? downwindDeg : null;
  if (angleDeg === null) return [];
  const lengthNm = Math.min(LONGEST_NM, LONGEST_SHARE * distanceNm(from, mark));
  const speedKn = speedAt(table, arrival.windKn, angleDeg);
  return [-1, 1].map((side) => {
    const headingDeg = arrival.windFromDeg + side * angleDeg;
    const [east, north] = overGround(headingDeg, speedKn, arrival.current);
    const share = lengthNm / Math.hypot(east, north);
    return [shifted(mark, -east * share, -north * share), mark];
  });
}

/** The angles that get the boat furthest into the wind and away from it. */
export function bestAngles(table: SpeedTable, windKn: number): BestAngles {
  const angles = [...new Set(table.speeds.flatMap(({ angles_deg }) => angles_deg))];
  const madeGoodKn = (angleDeg: number) =>
    speedAt(table, windKn, angleDeg) * Math.cos(toRadians(angleDeg));
  const best = (sign: number) =>
    angles.reduce((a, b) => (sign * madeGoodKn(b) > sign * madeGoodKn(a) ? b : a));
  return { upwindDeg: best(1), downwindDeg: best(-1) };
}

/**
 * Straight between the points of the table. Zero closer to the wind than the table goes, and where
 * the boat can carry no sails.
 */
export function speedAt({ speeds }: SpeedTable, windKn: number, angleDeg: number): number {
  const known = speeds.map((row) => ({
    at: row.wind_kn,
    value: hasNoSails(row, angleDeg)
      ? 0
      : between(
          row.angles_deg.map((at, i) => ({ at, value: row.speeds_kn[i] ?? 0 })),
          angleDeg,
        ),
  }));
  const [slowest] = known;
  if (slowest && windKn < slowest.at) return (slowest.value * windKn) / slowest.at;
  return between(known, windKn);
}

function hasNoSails(
  { no_sails_deg: gaps = [] }: SpeedTable['speeds'][number],
  angleDeg: number,
): boolean {
  return gaps.some(([from = 0, to = 0]) => from < angleDeg && angleDeg < to);
}

function between(points: { at: number; value: number }[], at: number): number {
  const next = points.findIndex((point) => point.at >= at);
  const [to, from] = [points[next], points[next - 1]];
  if (!to) return points.at(-1)?.value ?? 0;
  if (to.at === at) return to.value;
  if (!from) return 0;
  return from.value + ((at - from.at) / (to.at - from.at)) * (to.value - from.value);
}

function overGround(
  headingDeg: number,
  speedKn: number,
  current: TrackPoint['current'],
): [eastKn: number, northKn: number] {
  const drift = current ?? { speedKn: 0, toDeg: 0 };
  const [heading, to] = [toRadians(headingDeg), toRadians(drift.toDeg)];
  return [
    speedKn * Math.sin(heading) + drift.speedKn * Math.sin(to),
    speedKn * Math.cos(heading) + drift.speedKn * Math.cos(to),
  ];
}

function bearingDeg(from: Position, to: Position): number {
  const eastDeg = normalizeLonDeg(to.lonDeg - from.lonDeg) * Math.cos(toRadians(to.latDeg));
  return (Math.atan2(eastDeg, to.latDeg - from.latDeg) * 180) / Math.PI;
}

function shifted({ latDeg, lonDeg }: Position, eastNm: number, northNm: number): Position {
  return {
    latDeg: latDeg + northNm / NM_PER_DEGREE,
    lonDeg: normalizeLonDeg(lonDeg + eastNm / NM_PER_DEGREE / Math.cos(toRadians(latDeg))),
  };
}
