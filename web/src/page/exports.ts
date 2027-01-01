/** Files to save: a route as GPX, and a boat table as CSV and .pol. */

import type { TrackPoint } from '../engine/engine';
import type { Position } from '../position';
import { speedAt, type SpeedTable } from './laylines';

/** A position to about 10 centimeters. */
const DECIMALS = 6;

/** A point to steer for. */
export interface RoutePoint extends Position {
  timeUnixS: number;
  /** What to do there. */
  action: string;
}

/** A route for a chart plotter, if there is one, and a track with all points and times. */
export function toGpx(name: string, route: RoutePoint[] | null, track: TrackPoint[]): string {
  const place = ({ latDeg, lonDeg }: Position) =>
    `lat="${latDeg.toFixed(DECIMALS)}" lon="${lonDeg.toFixed(DECIMALS)}"`;
  const time = (unixS: number) =>
    `<time>${new Date(Math.round(unixS) * 1000).toISOString().replace('.000Z', 'Z')}</time>`;
  const routePoints = (route ?? []).map(
    (point) =>
      `    <rtept ${place(point)}>${time(point.timeUnixS)}<name>${escapeXml(point.action)}</name></rtept>`,
  );
  const trackPoints = track.map(
    (point) => `      <trkpt ${place(point)}>${time(point.timeUnixS)}</trkpt>`,
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Weather router" xmlns="http://www.topografix.com/GPX/1/1">',
    ...(route
      ? ['  <rte>', `    <name>${escapeXml(name)}</name>`, ...routePoints, '  </rte>']
      : []),
    '  <trk>',
    `    <name>${escapeXml(name)}</name>`,
    '    <trkseg>',
    ...trackPoints,
    '    </trkseg>',
    '  </trk>',
    '</gpx>',
    '',
  ].join('\n');
}

function escapeXml(text: string): string {
  const entities: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
  };
  return text.replace(/[&<>"]/g, (letter) => entities[letter] ?? letter);
}

/** One row for each wind angle and one column for each wind speed, in knots. */
export function toCsv(table: SpeedTable): string {
  return writeTable(table, 'wind angle/wind speed kn', ',');
}

/** The form that qtVlm and OpenCPN read. */
export function toPol(table: SpeedTable): string {
  return writeTable(table, 'TWA\\TWS', '\t');
}

/** The rows of the table have different angles, so what is missing is read between two points. */
function writeTable(table: SpeedTable, corner: string, separator: string): string {
  const winds = table.speeds.map(({ wind_kn }) => wind_kn);
  const angles = [...new Set([0, ...table.speeds.flatMap(({ angles_deg }) => angles_deg)])];
  const rows = angles
    .toSorted((a, b) => a - b)
    .map((angle) => [
      String(angle),
      ...winds.map((wind) => String(Number(speedAt(table, wind, angle).toFixed(2)))),
    ]);
  return [[corner, ...winds.map(String)], ...rows]
    .map((row) => `${row.join(separator)}\n`)
    .join('');
}
