const SECONDS_PER_HOUR = 3600;

/** Says how old the newest run is, but only if there should be a newer one by now. */
export function oldRunNotice(
  name: string,
  runTimeUnixS: number,
  nowUnixS: number,
  oldAfterHours: number,
): string[] {
  const ageHours = Math.round((nowUnixS - runTimeUnixS) / SECONDS_PER_HOUR);
  if (ageHours <= oldAfterHours) return [];
  return [`The newest ${name} run is ${ageHours} hours old. There should be a newer one by now.`];
}
