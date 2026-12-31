export interface Position {
  latDeg: number;
  lonDeg: number;
}

const NM_PER_DEGREE = 60;

export function distanceNm(from: Position, to: Position): number {
  const [fromLat, toLat] = [toRadians(from.latDeg), toRadians(to.latDeg)];
  const halfLat = (toLat - fromLat) / 2;
  const halfLon = toRadians(to.lonDeg - from.lonDeg) / 2;
  const h = Math.sin(halfLat) ** 2 + Math.cos(fromLat) * Math.cos(toLat) * Math.sin(halfLon) ** 2;
  return ((2 * Math.asin(Math.min(1, Math.sqrt(h))) * 180) / Math.PI) * NM_PER_DEGREE;
}

/** Brings a longitude into the range from -180 up to but not including 180. */
export function normalizeLonDeg(lonDeg: number): number {
  return ((((lonDeg + 180) % 360) + 360) % 360) - 180;
}

export function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}
