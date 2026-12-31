import {
  lastTimeUnixS,
  loadFirstThatFits,
  waitForAll,
  type LoadedWind,
  type TimeSpan,
} from '../weather/bestWind';
import type { LatLonBox } from '../weather/cropping';
import type { OpenMeteoModel } from '../weather/openMeteoModels';

/** One kind of water from the first model that is small enough, with what the sailor should know. */
export async function loadOpenMeteoWater(
  models: OpenMeteoModel[],
  area: LatLonBox,
  span: TimeSpan,
  noticeOnUse: string[],
  afterTheEnd: string,
): Promise<LoadedWind> {
  const { done, failures } = await waitForAll([
    loadFirstThatFits(models, area, span, Date.now() / 1000),
  ]);
  const files = done.flatMap(({ file }) => file ?? []);
  return {
    files: files.map(({ bytes }) => bytes),
    runs: files.map(({ run }) => ({ model: run.model.name, timeUnixS: run.timeUnixS })),
    notices: [
      ...failures,
      ...done.flatMap(({ notices }) => notices),
      ...files.flatMap(({ run }) => [
        ...noticeOnUse,
        ...endNotice(run.model.name, lastTimeUnixS(run), span, afterTheEnd),
      ]),
    ],
  };
}

/** Says so if a forecast stops before the passage might end. */
export function endNotice(
  name: string,
  endUnixS: number,
  { untilUnixS }: TimeSpan,
  afterTheEnd: string,
): string[] {
  if (endUnixS >= untilUnixS) return [];
  const end = new Date(endUnixS * 1000).toLocaleString('en-US', {
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  });
  return [`The forecast of ${name} ends on ${end} UTC. ${afterTheEnd}`];
}
