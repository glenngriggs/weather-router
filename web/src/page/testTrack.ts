import type { TrackPoint } from '../engine/engine';

const NM_PER_DEGREE = 60;

/** Sails legs one after the other from 0, 0, with a point each minute. */
export function sailLegs(
  legs: (Partial<TrackPoint> & { headingDeg: number; minutes: number })[],
): TrackPoint[] {
  let [latDeg, lonDeg, timeUnixS] = [0, 0, 0];
  const track: TrackPoint[] = [];
  for (const { minutes, ...leg } of legs) {
    for (let minute = 0; minute < minutes; minute++) {
      const point = trackPoint({ ...leg, latDeg, lonDeg, timeUnixS });
      track.push(point);
      const [milesNm, angle] = [point.speedKn / 60, (point.headingDeg * Math.PI) / 180];
      latDeg += (milesNm * Math.cos(angle)) / NM_PER_DEGREE;
      lonDeg += (milesNm * Math.sin(angle)) / NM_PER_DEGREE;
      timeUnixS += 60;
    }
  }
  const last = track.at(-1);
  return last ? [...track, { ...last, latDeg, lonDeg, timeUnixS }] : [];
}

export function trackPoint(more: Partial<TrackPoint> = {}): TrackPoint {
  return {
    latDeg: 0,
    lonDeg: 0,
    timeUnixS: 0,
    headingDeg: 0,
    speedKn: 10,
    isMotoring: false,
    sails: null,
    windKn: 12,
    windFromDeg: 0,
    gustKn: null,
    apparentWindKn: 15,
    apparentWindAngleDeg: 40,
    current: null,
    waves: null,
    ...more,
  };
}
