/** Loads the current for a passage: NOAA's coastal models, and a global model elsewhere. */

import { boxAround } from '../passageArea';
import type { Position } from '../position';
import {
  longestRun,
  orNameIt,
  waitForAll,
  type LoadedWind,
  type TimeSpan,
} from '../weather/bestWind';
import type { LatLonBox } from '../weather/cropping';
import { GLOBAL_CURRENT, GLOBAL_CURRENT_OCEAN } from '../weather/openMeteoModels';
import { oldRunNotice } from '../weather/runAge';
import { bytesPerHour, findCoastalRuns, readCoastalFile, type CoastalRun } from './coastalCurrent';
import { coastalModelsFor, isOnGreatLakes, type CoastalModel } from './coastalModels';
import { endNotice, loadOpenMeteoWater } from './openMeteoWater';

/**
 * Coastal models are read this far to each side of the way, so that a bay the boat never comes
 * near does not use up the download. Further out the global model is good enough.
 */
const COASTAL_MARGIN_NM = 15;
/** For all coastal models of a passage together. Half a minute at 10 megabits per second. */
const MOST_COASTAL_BYTES = 40_000_000;
/** With hours further apart than this, a tide would no longer look like a tide. */
const MOST_HOURS_APART = 3;
/** The engine needs an hour on each side of the start. */
const FEWEST_FILES = 2;
/** From one high tide to the next, where the moon drives it. */
const HOURS_PER_TIDE = 12.42;
const HOURS_PER_DAY = 24;
/** The northern Gulf took 4.2 hours on 2026-12-31, the longest of four models we looked at. */
const SLOWEST_RUN_HOURS = 5;

const GLOBAL_NOTICE =
  'Where NOAA has no coastal model, the current comes from a global model with a point every 5 nautical miles. It is weak near the shore and in bays, so do not trust it there. Its tides can turn one to two hours too early.';
const AFTER_THE_END = 'After that the route is worked out as if there were no current.';
const NOTHING_NOTICE =
  'No current is known for this area at that time. The route is worked out as if there were none.';
const GLOBAL_INSTEAD = 'The global model takes its place.';
const COAST_ONLY = 'Away from the coast the route is worked out as if there were no current.';

/** The files are in the order of preference. The way runs from start to finish over water. */
export async function loadCurrents(
  area: LatLonBox,
  fromUnixS: number,
  untilUnixS: number,
  way: Position[],
): Promise<LoadedWind> {
  const span = { fromUnixS, untilUnixS };
  const loadGlobal = () =>
    loadOpenMeteoWater(
      [GLOBAL_CURRENT, GLOBAL_CURRENT_OCEAN],
      area,
      span,
      [GLOBAL_NOTICE],
      AFTER_THE_END,
    );
  // The global model has no lakes.
  const isLake = isOnGreatLakes(area);
  const [coastal, global] = await Promise.all([
    loadCoastal(isLake ? area : boxAround(way, COASTAL_MARGIN_NM), span),
    isLake ? null : loadGlobal(),
  ]);
  const files = [...coastal.files, ...(global?.files ?? [])];
  return {
    files,
    runs: [...coastal.runs, ...(global?.runs ?? [])],
    notices: [
      ...coastal.notices,
      ...coastal.failures,
      ...(coastal.failures.length > 0 && global?.files.length ? [GLOBAL_INSTEAD] : []),
      ...(global?.notices ?? []),
      ...(files.length === 0 ? [NOTHING_NOTICE] : []),
      ...(coastal.files.length > 0 && global?.files.length === 0 ? [COAST_ONLY] : []),
    ],
  };
}

async function loadCoastal(
  area: LatLonBox,
  span: TimeSpan,
): Promise<LoadedWind & { failures: string[] }> {
  const models = coastalModelsFor(area).filter((model) => bytesPerHour(model, area) > 0);
  const found = await waitForAll(
    models.map((model) => orNameIt(model.name, findCoastalRun(model, span))),
  );
  const { hoursApart, choices } = chooseFiles(found.done, area, span);
  const read = await waitForAll(
    choices.map(async ({ run, fileNumbers }) => ({
      run,
      endUnixS: run.validTimesUnixS[fileNumbers.at(-1) ?? 0] ?? run.timeUnixS,
      bytes: await orNameIt(run.model.name, readCoastalFile(run, area, fileNumbers)),
    })),
  );
  const files = read.done.flatMap(({ bytes, ...rest }) => (bytes ? [{ bytes, ...rest }] : []));
  return {
    files: files.map(({ bytes }) => bytes),
    runs: files.map(({ run }) => ({ model: run.model.name, timeUnixS: run.timeUnixS })),
    notices: files.flatMap(({ run: { model, notices }, endUnixS }) => [
      ...notices,
      ...(model.isLake ? [] : tideNotice(model.name, Math.max(hoursApart, model.everyHours))),
      ...endNotice(
        model.name,
        endUnixS,
        span,
        model.isLake ? AFTER_THE_END : 'After that only the global model is left.',
      ),
    ]),
    failures: [...found.failures, ...read.failures],
  };
}

type ChosenRun = CoastalRun & { notices: string[] };

async function findCoastalRun(model: CoastalModel, span: TimeSpan): Promise<ChosenRun> {
  const nowUnixS = Date.now() / 1000;
  const runs = await findCoastalRuns(model, nowUnixS);
  const run = longestRun(runs, span);
  if (run === null) throw new Error('It has no forecast for the start.');
  const oldAfterHours = HOURS_PER_DAY / model.runHoursUtc.length + SLOWEST_RUN_HOURS;
  const newestUnixS = runs[0]?.timeUnixS ?? run.timeUnixS;
  return { ...run, notices: oldRunNotice(model.name, newestUnixS, nowUnixS, oldAfterHours) };
}

interface FileChoice {
  run: ChosenRun;
  /** Positions in the lists of the run. */
  fileNumbers: number[];
}

/**
 * Every hour if that is not too much to download, else every second or third. If even that is
 * too much, the last hours are left off.
 */
function chooseFiles(runs: ChosenRun[], area: LatLonBox, span: TimeSpan) {
  for (let hoursApart = 1; ; hoursApart++) {
    const choices = runs.map((run) => ({ run, fileNumbers: filesFor(run, span, hoursApart) }));
    const bytes = choices.reduce((sum, choice) => sum + bytesOf(choice, area), 0);
    if (bytes <= MOST_COASTAL_BYTES) return { hoursApart, choices };
    if (hoursApart < MOST_HOURS_APART) continue;
    const share = MOST_COASTAL_BYTES / bytes;
    const shorter = choices.map(({ run, fileNumbers }) => ({
      run,
      fileNumbers: fileNumbers.slice(
        0,
        Math.max(FEWEST_FILES, Math.floor(fileNumbers.length * share)),
      ),
    }));
    return { hoursApart, choices: shorter };
  }
}

function bytesOf({ run, fileNumbers }: FileChoice, area: LatLonBox): number {
  return fileNumbers.length * bytesPerHour(run.model, area);
}

/** From the last file at or before the start to the first one at or after the end. */
function filesFor(
  { model, validTimesUnixS }: CoastalRun,
  { fromUnixS, untilUnixS }: TimeSpan,
  hoursApart: number,
): number[] {
  const step = Math.ceil(hoursApart / model.everyHours);
  const first = validTimesUnixS.findLastIndex((time) => time <= fromUnixS);
  const numbers: number[] = [];
  for (let i = first; i < validTimesUnixS.length; i += step) {
    numbers.push(i);
    if ((validTimesUnixS[i] ?? Infinity) >= untilUnixS) break;
  }
  return numbers;
}

/** The engine draws a straight line between two hours, which cuts off the peak of a tide. */
function tideNotice(name: string, hoursApart: number): string[] {
  if (hoursApart === 1) return [];
  const lostShare = 1 - Math.cos((Math.PI * hoursApart) / HOURS_PER_TIDE);
  return [
    `${name} current is read every ${hoursApart} hours, so the route can miss up to ${Math.round(lostShare * 100)} percent of the peak of a tide.`,
  ];
}
