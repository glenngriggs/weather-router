/** The wind of one moment on the whole chart: fine around the route, and coarser further out. */

import type { Position } from '../position';
import { shareInside } from './fade';
import { sampleAt, sampleField, type Field } from './smoothCurve';
import { blendDirections, placeIn, speedsAt, windAt, type Wind, type WindGrid } from './windGrid';

export interface ChartWind {
  near: WindGrid;
  /** Null until it is loaded, and if there is none. */
  far: WindGrid | null;
}

/** An even grid of places, with its first one in the south west. */
export interface Raster {
  southDeg: number;
  westDeg: number;
  latStepDeg: number;
  lonStepDeg: number;
  rows: number;
  columns: number;
}

export interface WindMap {
  grids: ChartWind;
  at: (place: Position) => Wind | null;
  /** Row by row. Not a number where no wind is known. */
  speedsOn: (raster: Raster) => Float64Array;
}

export function windMapOf(grids: ChartWind, unixS: number): WindMap {
  const { near, far } = grids;
  const nearSpeeds = speedsAt(near, unixS);
  const shares = far && shareInside({ ...near, ...nearSpeeds }, { isOutsideKnown: false });
  const inside: Field | null = shares && {
    ...nearSpeeds,
    at: (row, column) =>
      row < 0 || row >= near.rows || column < 0 || column >= near.columns
        ? NaN
        : (shares[row * near.columns + column] ?? NaN),
  };
  const farSpeeds = far && speedsAt(far, unixS);
  return {
    grids,
    at: (place) => {
      const nearby = windAt(near, place, unixS);
      const wide = far && windAt(far, place, unixS);
      if (!nearby || !wide || !inside) return nearby ?? wide;
      const { row, column } = placeIn(near, place);
      const share = sampleAt(inside, row, column);
      return {
        speedKn: wide.speedKn + share * (nearby.speedKn - wide.speedKn),
        fromDeg: blendDirections([
          { share: 1 - share, fromDeg: wide.fromDeg },
          { share, fromDeg: nearby.fromDeg },
        ]),
      };
    },
    speedsOn: (raster) => {
      const nearby = sampleOn(raster, near, nearSpeeds);
      if (!far || !farSpeeds || !inside) return nearby;
      const wide = sampleOn(raster, far, farSpeeds);
      const share = sampleOn(raster, near, inside);
      return wide.map((wideKn, i) => {
        const nearKn = nearby[i] ?? NaN;
        if (Number.isNaN(nearKn)) return wideKn;
        return Number.isNaN(wideKn) ? nearKn : wideKn + (share[i] ?? 0) * (nearKn - wideKn);
      });
    },
  };
}

function sampleOn(raster: Raster, grid: WindGrid, field: Field): Float64Array {
  const atRows = Array.from(
    { length: raster.rows },
    (_, i) => (raster.southDeg + i * raster.latStepDeg - grid.southDeg) / grid.latStepDeg,
  );
  // Counted from the middle of the raster, so that the date line is nothing special.
  const eastDeg = raster.westDeg + (raster.columns * raster.lonStepDeg) / 2;
  const middleDeg = grid.westDeg + (grid.columns * grid.lonStepDeg) / 2;
  const turnsDeg = Math.round((eastDeg - middleDeg) / 360) * 360;
  const atColumns = Array.from(
    { length: raster.columns },
    (_, i) => (raster.westDeg + i * raster.lonStepDeg - turnsDeg - grid.westDeg) / grid.lonStepDeg,
  );
  return sampleField(field, atRows, atColumns);
}
