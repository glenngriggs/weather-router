/** Wind measured by buoys and shore stations, from the file the scheduled job makes. */

import { fetchJson } from '../fetchJson';
import type { Position } from '../position';
import { loadSiteStatus } from '../siteStatus';

/** Wind at 10 m, with one value for each hour. Null where nothing was measured. */
export interface Station extends Position {
  id: string;
  name: string;
  speedsKn: (number | null)[];
  /** Where the wind comes from. Also null in a calm. */
  fromDeg: (number | null)[];
}

export interface Observations {
  hoursUnixS: number[];
  stations: Station[];
  /** What the sailor should know, such as an update that failed. */
  notices: string[];
}

/** The file as docs/SITE_DATA.md describes it. */
interface ObservationsFile {
  first_hour_unix_s: number;
  stations: {
    id: string;
    name: string;
    lat_deg: number;
    lon_deg: number;
    speed_kn: (number | null)[];
    from_deg: (number | null)[];
  }[];
}

const OBSERVATIONS_URL = `${import.meta.env.BASE_URL}data/observations.json`;
const HOURS = 48;
const SECONDS_PER_HOUR = 3600;

export async function loadObservations(): Promise<Observations> {
  const { problem, newestUnixS } = (await loadSiteStatus()).observations;
  if (newestUnixS === null) throw new Error(`There is no measured wind now: ${problem}.`);
  const file = (await fetchJson(OBSERVATIONS_URL, 'The measured wind')) as ObservationsFile;
  return {
    notices: problem === null ? [] : [`The measured wind has gaps or is old: ${problem}.`],
    hoursUnixS: Array.from(
      { length: HOURS },
      (_, i) => file.first_hour_unix_s + i * SECONDS_PER_HOUR,
    ),
    stations: file.stations.map((station) => ({
      id: station.id,
      name: station.name,
      latDeg: station.lat_deg,
      lonDeg: station.lon_deg,
      speedsKn: station.speed_kn,
      fromDeg: station.from_deg,
    })),
  };
}
