/**
 * The first time after another one with this day of the month and time of day. Forecast texts
 * leave out the month.
 */
export function nextUtcTime(fromUnixS: number, day: number, hour: number, minute: number): number {
  const from = new Date(fromUnixS * 1000);
  const inMonth = (month: number) =>
    Date.UTC(from.getUTCFullYear(), month, day, hour, minute) / 1000;
  const thisMonth = inMonth(from.getUTCMonth());
  return thisMonth >= fromUnixS ? thisMonth : inMonth(from.getUTCMonth() + 1);
}
