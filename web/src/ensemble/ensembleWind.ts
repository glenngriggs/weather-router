/** Loads the wind of all members of the ECMWF ensemble, each as a file for the engine. */

import { endNotice } from '../water/openMeteoWater';
import type { TimeSpan } from '../weather/bestWind';
import { cropLatLon, type LatLonBox } from '../weather/cropping';
import type { Crop, VariableName } from '../weather/windFile';
import {
  findTiles,
  openArchive,
  type ArchiveVariable,
  type EnsembleArchive,
} from './ensembleArchive';
import {
  IncompleteRunError,
  readMemberFiles,
  type DownloadProgress,
  type LeadTime,
  type TileToRead,
} from './memberFiles';
import { listTileAreas } from './tileAreas';

/** What a download would be, so that the page can ask before it starts. */
export interface EnsembleOffer {
  runTimeUnixS: number;
  downloadBytes: number;
  /** What the sailor should know, such as an older run being used. */
  notices: string[];
  request: EnsembleRequest;
  leadTimes: LeadTime[];
  tiles: TileToRead[];
  /** What to try if this run turns out to have holes. */
  others: Candidate[];
}

export interface LoadedEnsemble {
  /** One wind file for each member, in order. Member 0 starts from the unchanged measurements. */
  members: Uint8Array<ArrayBuffer>[];
  runTimeUnixS: number;
  notices: string[];
}

interface EnsembleRequest {
  archive: EnsembleArchive;
  crop: Crop;
  span: TimeSpan;
}

interface Candidate {
  /** Position of the run in the archive. */
  run: number;
  timeUnixS: number;
  newestTimeUnixS: number;
  withGust: boolean;
}

const NAME = 'ECMWF ensemble';
const SECONDS_PER_HOUR = 3600;
const HOURS_PER_DAY = 24;
const SECONDS_PER_DAY = HOURS_PER_DAY * SECONDS_PER_HOUR;
/** There is one run a day, and it is ready about 9 hours after it starts. */
const DAYS_TO_LOOK_BACK = 4;
/** The points around the box are enough to interpolate. One more can cost another row of tiles. */
const MARGIN_CELLS = 0;
/**
 * For the unpacked wind of all members. The page needs more than twice as much at its peak: the
 * Canaries to Antigua for 12 days, 417 MB, took 1 GB in Chromium. A tab cannot count on 2 GB.
 */
const MOST_UNPACKED_BYTES = 600_000_000;

const WIND: [ArchiveVariable, VariableName][] = [
  ['wind_u_10m', 'wind_u'],
  ['wind_v_10m', 'wind_v'],
];
const WIND_AND_GUST: typeof WIND = [...WIND, ['wind_gust_10m', 'gust']];

const NO_GUST_NOTICE = `The ${NAME} has no gusts right now, so its routes do not keep your gust limit.`;
const AFTER_THE_END = 'A route that takes longer cannot be worked out with it.';

/** Picks the newest complete run and tells the size. Reads only lists, no weather yet. */
export async function findEnsemble(
  box: LatLonBox,
  span: TimeSpan,
  nowUnixS: number,
): Promise<EnsembleOffer> {
  try {
    const archive = await openArchive();
    const crop = cropLatLon(archive.grid, box, MARGIN_CELLS);
    if (crop === null) throw new Error(`This area is outside the ${NAME}.`);
    const request = { archive, crop, span };
    const candidates = listCandidates(archive, span, nowUnixS);
    return await offerFirst(request, candidates);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new Error(`The lists of the ${NAME} are damaged or have a new form.`, { cause: error });
  }
}

/** Reads what was offered. If that run has holes after all, it goes on with the one before it. */
export async function loadEnsemble(
  offer: EnsembleOffer,
  onProgress: (progress: DownloadProgress) => void,
): Promise<LoadedEnsemble> {
  for (let current = offer; ;) {
    try {
      const members = await readOffer(current, onProgress);
      return { members, runTimeUnixS: current.runTimeUnixS, notices: current.notices };
    } catch (error) {
      if (!(error instanceof IncompleteRunError)) throw error;
    }
    current = await offerFirst(current.request, current.others);
  }
}

/**
 * The runs that started before the passage and reach into it, newest first. An older run with
 * gusts is better than a newer one without.
 */
function listCandidates(
  { runTimesUnixS, leadTimesS }: EnsembleArchive,
  { fromUnixS }: TimeSpan,
  nowUnixS: number,
): Candidate[] {
  const longestLeadS = leadTimesS.at(-1) ?? 0;
  const oldestUnixS = nowUnixS - DAYS_TO_LOOK_BACK * SECONDS_PER_DAY;
  const runs = runTimesUnixS
    .map((timeUnixS, run) => ({ run, timeUnixS }))
    .filter(({ timeUnixS }) => timeUnixS >= oldestUnixS && timeUnixS <= fromUnixS)
    .filter(({ timeUnixS }) => timeUnixS + longestLeadS > fromUnixS)
    .reverse();
  const [newest] = runs;
  if (!newest) throw new Error(`The ${NAME} has no forecast for that time.`);
  return [true, false].flatMap((withGust) =>
    runs.map((run) => ({ ...run, newestTimeUnixS: newest.timeUnixS, withGust })),
  );
}

async function offerFirst(
  request: EnsembleRequest,
  candidates: Candidate[],
): Promise<EnsembleOffer> {
  for (const [i, candidate] of candidates.entries()) {
    const leadTimes = selectLeadTimes(request, candidate.timeUnixS);
    const tiles = await findAllTiles(request, candidate);
    if (tiles === null) continue;
    return {
      runTimeUnixS: candidate.timeUnixS,
      downloadBytes: tiles.reduce((sum, { stored }) => sum + stored.sizeBytes, 0),
      notices: [...listNotices(request, candidate), ...cutNotice(request, leadTimes)],
      request,
      leadTimes,
      tiles,
      others: candidates.slice(i + 1),
    };
  }
  throw new Error(
    `There is no complete run of the ${NAME} from the last ${DAYS_TO_LOOK_BACK} days.`,
  );
}

/** Null if anything is missing. One tile of every variable comes first, to find holes early. */
async function findAllTiles(
  { archive, crop }: EnsembleRequest,
  { run, withGust }: Candidate,
): Promise<TileToRead[] | null> {
  const { grid, rowTiles, columnTiles } = archive;
  const areas = listTileAreas(grid, crop, rowTiles.tileCells, columnTiles.tileCells);
  const positions = areas.map(({ rows, columns }) => ({ row: rows.tile, column: columns.tile }));
  const byVariable = await Promise.all(
    (withGust ? WIND_AND_GUST : WIND).map(async ([stored, variable]) => ({
      variable,
      tiles: await findTiles(archive, stored, run, positions),
    })),
  );
  if (byVariable.some(({ tiles }) => tiles === null)) return null;
  return areas.flatMap((area, i) =>
    byVariable.flatMap(({ variable, tiles }) => {
      const stored = tiles?.[i];
      return stored ? [{ variable, area, stored }] : [];
    }),
  );
}

function readOffer(
  { request: { archive, crop }, runTimeUnixS, leadTimes, tiles }: EnsembleOffer,
  onProgress: (progress: DownloadProgress) => void,
): Promise<Uint8Array<ArrayBuffer>[]> {
  const description = {
    model: NAME,
    source: archive.store.url,
    runTimeUnixS,
    modelLastTimeUnixS: lastTimeUnixS(archive, runTimeUnixS),
    validTimesUnixS: leadTimes.map(({ hour }) => runTimeUnixS + hour * SECONDS_PER_HOUR),
    windAxes: 'true_north' as const,
    grid: { ...archive.grid, crop },
  };
  return readMemberFiles(archive, tiles, leadTimes, crop, description, onProgress);
}

/** From the last hour at or before the start to the end of the run, or as far as there is room. */
function selectLeadTimes(
  { archive: { leadTimesS, memberCount }, crop, span: { fromUnixS, untilUnixS } }: EnsembleRequest,
  runTimeUnixS: number,
): LeadTime[] {
  const first = leadTimesS.findLastIndex((leadS) => runTimeUnixS + leadS <= fromUnixS);
  const last = leadTimesS.findIndex((leadS) => runTimeUnixS + leadS >= untilUnixS);
  const available = leadTimesS.length - first;
  const needed = last === -1 ? available : last + 1 - first;
  const valuesPerHour = crop.rows * crop.columns * memberCount * WIND_AND_GUST.length;
  const count = countHours({ needed, available }, valuesPerHour * Int16Array.BYTES_PER_ELEMENT);
  return leadTimesS
    .map((leadS, number) => ({ number, hour: leadS / SECONDS_PER_HOUR }))
    .slice(first, first + count);
}

/**
 * How many hours of the run to unpack. A tile holds all of them, so the ones after the passage are
 * no further download. Members with little wind need them.
 */
export function countHours(
  { needed, available }: { needed: number; available: number },
  bytesPerHour: number,
): number {
  const thatFit = Math.floor(MOST_UNPACKED_BYTES / bytesPerHour);
  if (needed > thatFit) {
    throw new Error(`This area is too large to load the ${NAME} in a browser.`);
  }
  return Math.min(available, thatFit);
}

function lastTimeUnixS({ leadTimesS }: EnsembleArchive, runTimeUnixS: number): number {
  return runTimeUnixS + (leadTimesS.at(-1) ?? 0);
}

/** Says so if there was no room for the last hours of the run. */
function cutNotice({ archive }: EnsembleRequest, leadTimes: LeadTime[]): string[] {
  const lastHour = leadTimes.at(-1)?.hour ?? 0;
  if (lastHour * SECONDS_PER_HOUR >= (archive.leadTimesS.at(-1) ?? 0)) return [];
  const days = Math.floor(lastHour / HOURS_PER_DAY);
  return [
    `This area is large, so only the first ${days} days of the ${NAME} are loaded. Members with little wind may not arrive in that time.`,
  ];
}

function listNotices(
  { archive, span }: EnsembleRequest,
  { timeUnixS, newestTimeUnixS, withGust }: Candidate,
): string[] {
  const notices = endNotice(`the ${NAME}`, lastTimeUnixS(archive, timeUnixS), span, AFTER_THE_END);
  if (timeUnixS < newestTimeUnixS) {
    notices.unshift(
      `The ${NAME} run from ${day(newestTimeUnixS)} is not complete. Using the one from ${day(timeUnixS)}.`,
    );
  }
  if (!withGust) notices.push(NO_GUST_NOTICE);
  return notices;
}

function day(timeUnixS: number): string {
  return new Date(timeUnixS * 1000).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}
