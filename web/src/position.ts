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

/** Places on the shortest way over the earth, no further apart than this, without the first. */
export function pointsBetween(from: Position, to: Position, stepNm: number): Position[] {
  const lengthNm = distanceNm(from, to);
  const steps = Math.max(1, Math.ceil(lengthNm / stepNm));
  const angle = toRadians(lengthNm / NM_PER_DEGREE);
  const [a, b] = [toVector(from), toVector(to)];
  return Array.from({ length: steps - 1 }, (_, i) => {
    const share = (i + 1) / steps;
    const [shareA, shareB] = [Math.sin((1 - share) * angle), Math.sin(share * angle)];
    const [x, y, z] = [0, 1, 2].map((axis) => shareA * (a[axis] ?? 0) + shareB * (b[axis] ?? 0));
    return toPosition(x ?? 0, y ?? 0, z ?? 0);
  }).concat({ latDeg: to.latDeg, lonDeg: to.lonDeg });
}

function toVector({ latDeg, lonDeg }: Position): number[] {
  const [lat, lon] = [toRadians(latDeg), toRadians(lonDeg)];
  return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
}

function toPosition(x: number, y: number, z: number): Position {
  const degrees = (radians: number) => (radians * 180) / Math.PI;
  return { latDeg: degrees(Math.atan2(z, Math.hypot(x, y))), lonDeg: degrees(Math.atan2(y, x)) };
}
