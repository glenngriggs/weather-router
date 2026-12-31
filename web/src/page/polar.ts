/** The speed curves of a boat as points of a drawing. */

import { speedAt, type SpeedTable } from './laylines';

const STEP_DEG = 5;

/**
 * For the starboard side. The bow points up, and the middle of the drawing is 0, 0. It has a gap
 * where the boat can carry no sails.
 */
export function polarCurve(table: SpeedTable, windKn: number, pxPerKn: number): string {
  const closest = closestDeg(table, windKn);
  const angles = Array.from({ length: 180 / STEP_DEG + 1 }, (_, i) => i * STEP_DEG);
  let command = 'M';
  return [closest, ...angles.filter((angle) => angle > closest)]
    .map((angle) => {
      const speedKn = speedAt(table, windKn, angle);
      if (speedKn === 0) {
        command = 'M';
        return '';
      }
      const [x, y] = onPolar(angle, speedKn * pxPerKn);
      const step = `${command}${x.toFixed(1)},${y.toFixed(1)}`;
      command = 'L';
      return step;
    })
    .join('');
}

/** For a table: the speed, or why there is none. */
export function describeSpeed(table: SpeedTable, windKn: number, angleDeg: number): string {
  const speedKn = speedAt(table, windKn, angleDeg);
  if (speedKn > 0) return speedKn.toFixed(1);
  return angleDeg < closestDeg(table, windKn) ? 'too close' : 'no sails';
}

function closestDeg({ speeds }: SpeedTable, windKn: number): number {
  return speeds.find(({ wind_kn }) => wind_kn >= windKn)?.angles_deg[0] ?? 0;
}

/** Where a wind angle and a distance from the middle are. */
export function onPolar(angleDeg: number, px: number): [x: number, y: number] {
  const angle = (angleDeg * Math.PI) / 180;
  return [px * Math.sin(angle), -px * Math.cos(angle)];
}

export function fastestKn(table: SpeedTable, winds: number[]): number {
  const angles = Array.from({ length: 180 / STEP_DEG + 1 }, (_, i) => i * STEP_DEG);
  return Math.max(...winds.flatMap((wind) => angles.map((angle) => speedAt(table, wind, angle))));
}
