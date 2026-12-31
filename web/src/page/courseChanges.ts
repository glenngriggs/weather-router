/** The log of a route: each time the crew has something to do. */

import type { TrackPoint } from '../engine/engine';
import { lengthNm } from '../passageArea';
import { normalizeLonDeg, toRadians, type Position } from '../position';
import { windAngleDeg } from './trackPoints';

export interface CourseChange extends Position {
  timeUnixS: number;
  /** The mean heading up to the next change. */
  headingDeg: number;
  windKn: number;
  /** Such as "Tack" or "Come right". */
  action: string;
}

const NM_PER_DEGREE = 60;
/** A leg may bend this much, as a share of the route, before it counts as two. */
const BEND_SHARE = 0.005;
const SMALLEST_BEND_NM = 0.1;
/** Smaller changes of the mean heading are steering, not a new course. */
const SMALLEST_TURN_DEG = 5;
/** The wind can swing over the stern for a moment. That is not a gybe. */
const SHORTEST_BOARD_S = 300;

/** A stretch on one tack or under engine, from one track point to another. */
interface Board {
  first: number;
  last: number;
  isPort: boolean;
  isMotoring: boolean;
}

/** A part of a board with one heading. */
interface Leg {
  first: number;
  last: number;
  board: Board;
  /** What the crew does at its start. */
  action: string;
}

/** `markPoints` are the track points at which the marks are passed. They have names or numbers. */
export function courseChanges(
  track: TrackPoint[],
  markPoints: number[] = [],
  markNames: string[] = [],
): CourseChange[] {
  const sailPoints = sailChangesOf(track);
  const stops = [...new Set([...markPoints, ...sailPoints])].toSorted((a, b) => a - b);
  const legs: Leg[] = [];
  for (const next of boardsOf(track).flatMap((board) => cutBoard(track, board, stops))) {
    const before = legs.at(-1);
    const mark = markPoints.indexOf(next.first);
    const [first, ...others] = [
      mark < 0 ? '' : (markNames[mark] ?? `Mark ${mark + 1}`),
      before ? describeTurn(track, before, next) : 'Leave',
      sailPoints.includes(next.first) ? `Change to ${track[next.first]?.sails ?? ''}` : '',
    ].filter(Boolean);
    if (first) {
      const action = [first, ...others.map((other) => other.toLowerCase())].join(', ');
      legs.push({ ...next, action });
    } else if (before) before.last = next.last;
  }
  return legs.flatMap((leg) => {
    const start = track[leg.first];
    if (!start) return [];
    const { latDeg, lonDeg, timeUnixS, windKn } = start;
    const { headingDeg } = meanAngles(track, leg);
    return [{ latDeg, lonDeg, timeUnixS, windKn, headingDeg, action: leg.action }];
  });
}

/** The first change after this time. */
export function nextChange(changes: CourseChange[], unixS: number): CourseChange | undefined {
  return changes.find(({ timeUnixS }) => timeUnixS > unixS);
}

/** The points from which the boat carries other sails. Under engine they stay as they were. */
function sailChangesOf(track: TrackPoint[]): number[] {
  return track.flatMap(({ sails }, i) => {
    const before = track[i - 1]?.sails;
    return before && sails && sails !== before ? [i] : [];
  });
}

function boardsOf(track: TrackPoint[]): Board[] {
  const boards: Board[] = [];
  track.forEach((point, i) => {
    const { isMotoring } = point;
    const isPort = windAngleDeg(point) < 0;
    const open = boards.at(-1);
    const isSame = open?.isMotoring === isMotoring && (isMotoring || open.isPort === isPort);
    if (open && isSame) open.last = i;
    else {
      if (open) open.last = i;
      boards.push({ first: i, last: i, isPort, isMotoring });
    }
  });
  return joinShort(track, boards);
}

/** A board that ends at once belongs to the one before it, and the next one too if it goes on. */
function joinShort(track: TrackPoint[], boards: Board[]): Board[] {
  const kept: Board[] = [];
  const secondsOf = ({ first, last }: Board) =>
    (track[last]?.timeUnixS ?? 0) - (track[first]?.timeUnixS ?? 0);
  for (const board of boards) {
    const before = kept.at(-1);
    const goesOn = before?.isPort === board.isPort && before.isMotoring === board.isMotoring;
    if (before && (goesOn || secondsOf(board) < SHORTEST_BOARD_S)) before.last = board.last;
    else kept.push({ ...board });
  }
  return kept;
}

/** Cuts a board at each mark and change of sails, and where it bends. */
function cutBoard(track: TrackPoint[], board: Board, stops: number[]): Piece[] {
  const mostNm = Math.max(SMALLEST_BEND_NM, BEND_SHARE * lengthNm(track));
  const inside = stops.filter((point) => point > board.first && point < board.last);
  const cuts = [board.first, ...inside, board.last];
  const corners = cuts
    .slice(1)
    .flatMap((to, i) => [cuts[i] ?? to, ...bendsBetween(track, cuts[i] ?? to, to, mostNm)]);
  return corners.map((first, i) => ({ first, last: corners[i + 1] ?? board.last, board }));
}

/** The points that are needed to stay this close to the track (Douglas and Peucker). */
function bendsBetween(track: TrackPoint[], from: number, to: number, mostNm: number): number[] {
  const [start, end] = [track[from], track[to]];
  if (!start || !end) return [];
  const [endEast, endNorth] = milesFrom(start, end);
  const legNm = Math.hypot(endEast, endNorth);
  let [furthest, furthestNm] = [from, mostNm];
  for (let i = from + 1; i < to; i++) {
    const [east, north] = milesFrom(start, track[i] ?? start);
    const awayNm =
      legNm === 0 ? Math.hypot(east, north) : Math.abs(east * endNorth - north * endEast) / legNm;
    if (awayNm > furthestNm) [furthest, furthestNm] = [i, awayNm];
  }
  if (furthest === from) return [];
  return [
    ...bendsBetween(track, from, furthest, mostNm),
    furthest,
    ...bendsBetween(track, furthest, to, mostNm),
  ];
}

function milesFrom(origin: Position, place: Position): [eastNm: number, northNm: number] {
  const eastDeg = normalizeLonDeg(place.lonDeg - origin.lonDeg);
  return [
    eastDeg * NM_PER_DEGREE * Math.cos(toRadians(origin.latDeg)),
    (place.latDeg - origin.latDeg) * NM_PER_DEGREE,
  ];
}

type Piece = Omit<Leg, 'action'>;

/** Empty if the crew has nothing to do. */
function describeTurn(track: TrackPoint[], before: Piece, now: Piece): string {
  if (now.board.isMotoring && !before.board.isMotoring) return 'Start the engine';
  if (!now.board.isMotoring && before.board.isMotoring) return 'Stop the engine and sail';
  const [old, next] = [meanAngles(track, before), meanAngles(track, now)];
  const turnDeg = normalizeLonDeg(next.headingDeg - old.headingDeg);
  if (now.board !== before.board && now.board.isPort !== before.board.isPort) {
    // Through the wind with the bow if that is the shorter way around, else with the stern.
    return old.offWindDeg + next.offWindDeg < 180 ? 'Tack' : 'Gybe';
  }
  if (Math.abs(turnDeg) < SMALLEST_TURN_DEG) return '';
  return turnDeg > 0 ? 'Come right' : 'Come left';
}

function meanAngles(track: TrackPoint[], { first, last }: Piece) {
  const points = track.slice(first, Math.max(last, first + 1));
  let [east, north, offWindDeg] = [0, 0, 0];
  for (const point of points) {
    east += Math.sin(toRadians(point.headingDeg));
    north += Math.cos(toRadians(point.headingDeg));
    offWindDeg += Math.abs(windAngleDeg(point)) / points.length;
  }
  return { headingDeg: ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360, offWindDeg };
}
