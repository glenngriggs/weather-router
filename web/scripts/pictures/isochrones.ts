/** Lines of equal time around a start, in the wind of now, from the same search as on the site. */

import { outlineOf } from '../../src/chart/chartShapes';
import { boatOf, loadTable } from '../../src/page/boats';
import { emptyField, firstTimes, toPlan } from '../../src/page/form';
import { FIRST_SETTINGS } from '../../src/page/settings';
import { Planner, type DaySailArea } from '../../src/planning/plan';
import { distanceNm, type Position } from '../../src/position';

export interface Isochrone {
  hours: number;
  /** In pieces, because it ends at the land. */
  lines: Position[][];
  /** The place on it that is furthest from the start. */
  label: Position;
}

const START = { label: 'Newport', latDeg: 41.42, lonDeg: -71.36, zone: 'America/New_York' };
const BOAT = boatOf('f-27');
const HOURS = [1, 2, 3, 4, 5];
/** The search only keeps places from which the boat can be back by then. That must not cut the lines. */
const BACK_AFTER_HOURS = 24;
const SECONDS_PER_HOUR = 3600;

export async function findIsochrones(): Promise<{ start: Position; isochrones: Isochrone[] }> {
  const nowUnixS = Date.now() / 1000;
  const start = { ...emptyField(), text: START.label, place: START };
  const form = {
    from: start,
    to: start,
    boatId: BOAT.id,
    mode: 'race' as const,
    ...firstTimes(nowUnixS, START.zone),
    everyHours: 3 as const,
    backBy: '',
    marks: [],
    areas: [],
  };
  const table = await loadTable(BOAT, form.mode);
  const { question } = toPlan(form, FIRST_SETTINGS, BOAT, table, nowUnixS);
  const { departureUnixS } = question;
  const backByUnixS = departureUnixS + BACK_AFTER_HOURS * SECONDS_PER_HOUR;
  const area = await new Planner().findDaySailArea(question, backByUnixS);
  return {
    start: START,
    isochrones: HOURS.map((hours) => isochroneAt(area, departureUnixS, hours)),
  };
}

function isochroneAt(area: DaySailArea, departureUnixS: number, hours: number): Isochrone {
  const untilUnixS = departureUnixS + hours * SECONDS_PER_HOUR;
  const isReached = (cell: { earliestArrivalUnixS: number }) =>
    cell.earliestArrivalUnixS <= untilUnixS;
  const reached = area.cells.filter(isReached);
  const beyond = area.cells.filter((cell) => !isReached(cell));
  // Where there is no water beyond the outline, it is the coast and not a line of equal time.
  const isInWater = (place: Position) =>
    beyond.some((cell) => distanceNm(cell, place) < area.cellNm);

  const lines: Position[][] = [];
  for (const ring of outlineOf([{ ...area, cells: reached }]).geometry.coordinates.flat()) {
    let line: Position[] = [];
    for (const [lonDeg = 0, latDeg = 0] of ring) {
      const place = { latDeg, lonDeg };
      if (isInWater(place)) line.push(place);
      else if (line.length > 0) {
        lines.push(line);
        line = [];
      }
    }
    lines.push(line);
  }
  const places = lines.flat();
  const label = places.reduce(
    (furthest, place) =>
      distanceNm(START, place) > distanceNm(START, furthest) ? place : furthest,
    START,
  );
  return { hours, lines, label };
}
