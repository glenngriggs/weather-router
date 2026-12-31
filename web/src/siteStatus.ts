/** How the job that makes the site's own weather files did last time. See docs/SITE_DATA.md. */

import { fetchJson } from './fetchJson';
import type { LatLonBox } from './weather/cropping';

export interface SiteStatus {
  observations: PartStatus;
  lakeWaves: PartStatus & { areas: { lake: string; box: LatLonBox }[] };
}

interface PartStatus {
  /** Null if there is no file. */
  newestUnixS: number | null;
  /** What went wrong, without a period at the end. */
  problem: string | null;
}

interface PartInFile {
  newest_data_unix_s: number | null;
  problem: string | null;
}

interface StatusFile {
  observations: PartInFile;
  lake_waves: PartInFile & {
    areas: Record<
      string,
      { south_deg: number; west_deg: number; north_deg: number; east_deg: number }
    >;
  };
}

/** The folder with these files. */
export const SITE_DATA_URL = `${import.meta.env.BASE_URL}data/`;

export async function loadSiteStatus(): Promise<SiteStatus> {
  const url = `${SITE_DATA_URL}status.json`;
  const what = "The list of the site's weather files";
  const file = await fetchJson(url, what);
  if (!isStatusFile(file)) throw new Error(`${what} is not complete.`);
  const areas = Object.entries(file.lake_waves.areas).map(([lake, box]) => ({
    lake,
    box: {
      southDeg: box.south_deg,
      westDeg: box.west_deg,
      northDeg: box.north_deg,
      eastDeg: box.east_deg,
    },
  }));
  return {
    observations: readPart(file.observations),
    lakeWaves: { ...readPart(file.lake_waves), areas },
  };
}

/** The file can be damaged, or from another version of the job. */
function isStatusFile(file: unknown): file is StatusFile {
  const { observations, lake_waves } = (file ?? {}) as Partial<StatusFile>;
  return (
    isPart(observations) &&
    isPart(lake_waves) &&
    isObject(lake_waves.areas) &&
    Object.values(lake_waves.areas).every(
      (box) =>
        isObject(box) &&
        [box.south_deg, box.west_deg, box.north_deg, box.east_deg].every(Number.isFinite),
    )
  );
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

function isPart(part: PartInFile | undefined): part is PartInFile {
  const isKnown = (value: unknown, type: string) => value === null || typeof value === type;
  return isKnown(part?.newest_data_unix_s, 'number') && isKnown(part?.problem, 'string');
}

function readPart({ newest_data_unix_s, problem }: PartInFile): PartStatus {
  // "DownloadError: The server is down." is for the log of the job.
  const reason = problem?.replace(/^\w+Error: /, '').replace(/\.$/, '') ?? null;
  return { newestUnixS: newest_data_unix_s, problem: reason };
}
