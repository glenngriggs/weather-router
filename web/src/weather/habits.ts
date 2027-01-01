/**
 * Takes two steady habits of HRRR out of its wind: on the Great Lakes it is turned too far
 * clockwise, and on the West Coast it is too strong. The numbers were learned from ten years of
 * wind at buoys and shore stations. Only the two that also passed a test on new data are used,
 * see "Should HRRR be corrected?" in docs/BACKTEST.md. The rest of the file stays out.
 */

import learned from '../../../weather/corrections/hrrr.json';
import { toRadians, type Position } from '../position';
import { placeOfNode } from './cropping';
import { MISSING, type Crop, type LambertGrid } from './windFile';

export interface Habit {
  region: (typeof learned.regions)[number];
  speedFactor: number;
  /** Added to the direction the wind comes from, so below 0 turns it counterclockwise. */
  turnDeg: number;
}

type Integers = Int16Array<ArrayBuffer>;

/**
 * Our own choice, so that the wind does not jump. The correction grows from nothing at the start
 * of a run to all of it at this hour. The test on new data began at hour 6.
 */
const FULL_AFTER_HOURS = 6;
/** Our own choice too. As wide as the fade between two models in engine/src/best_wind.rs. */
const EDGE_FADE_NM = 30;
const NM_PER_DEGREE = 60;

/** The regions do not overlap. */
export const HABITS: Habit[] = [
  { ...learnedFor('Great Lakes'), speedFactor: 1 },
  // The turn that was learned here as well has not been tested on new data.
  { ...learnedFor('West Coast'), turnDeg: 0 },
];

/** What was learned for the version of HRRR that runs now and the hours up to the last one. */
function learnedFor(name: string): Habit {
  const version = learned.versions.at(-1)?.name;
  const lastHour = Math.max(...learned.corrections.map((one) => one.last_hour_ahead));
  const region = learned.regions.find((one) => one.name === name);
  const found = learned.corrections.find(
    (one) => one.region === name && one.version === version && one.last_hour_ahead === lastHour,
  );
  if (!region || !found) throw new Error(`There is no correction of HRRR for the ${name}.`);
  return { region, speedFactor: found.speed_factor, turnDeg: found.turn_deg };
}

/** What is done to the wind of HRRR at this place and hour of its run. Null if nothing is. */
export function habitAt(place: Position, hoursAhead: number): Habit | null {
  for (const habit of HABITS) {
    const share = shareOfPlace(habit, place) * shareOfHour(hoursAhead);
    if (share > 0) return partOf(habit, share);
  }
  return null;
}

/** This share of a correction. Less of it is used where it fades. */
export function partOf({ region, speedFactor, turnDeg }: Habit, share: number): Habit {
  return { region, speedFactor: 1 + share * (speedFactor - 1), turnDeg: share * turnDeg };
}

/**
 * Corrects the wind of HRRR where it stands, ordered by time and then by grid point. It follows
 * weather/src/weather_router_wind/correction.py. A turn is the same along the grid as along north.
 */
export function correctHabits(
  windU: Integers,
  windV: Integers,
  grid: LambertGrid & { crop: Crop },
  hoursAhead: number[],
): void {
  const { first_row, first_column, rows, columns } = grid.crop;
  const cells = rows * columns;
  for (let cell = 0; cell < cells; cell++) {
    const row = first_row + Math.floor(cell / columns);
    const place = placeOfNode(grid, row, first_column + (cell % columns));
    for (const habit of HABITS) {
      const placeShare = shareOfPlace(habit, place);
      if (placeShare === 0) continue;
      hoursAhead.forEach((hour, step) => {
        const { speedFactor, turnDeg } = partOf(habit, placeShare * shareOfHour(hour));
        const turnRad = toRadians(turnDeg);
        const [sin, cos] = [speedFactor * Math.sin(turnRad), speedFactor * Math.cos(turnRad)];
        const at = step * cells + cell;
        const [u, v] = [windU[at] ?? MISSING, windV[at] ?? MISSING];
        if (u === MISSING || v === MISSING) return;
        windU[at] = Math.round(u * cos + v * sin);
        windV[at] = Math.round(v * cos - u * sin);
      });
    }
  }
}

function shareOfHour(hoursAhead: number): number {
  return clampShare(hoursAhead / FULL_AFTER_HOURS);
}

/** 0 at the edge of the region and outside of it. */
function shareOfPlace({ region }: Habit, { latDeg, lonDeg }: Position): number {
  const { south, west, north, east } = region;
  const eastNm = NM_PER_DEGREE * Math.cos(toRadians(latDeg));
  const insideNm = Math.min(
    (latDeg - south) * NM_PER_DEGREE,
    (north - latDeg) * NM_PER_DEGREE,
    (lonDeg - west) * eastNm,
    (east - lonDeg) * eastNm,
  );
  return clampShare(insideNm / EDGE_FADE_NM);
}

function clampShare(share: number): number {
  return Math.min(1, Math.max(0, share));
}
