/** Decides how much of the ensemble to load, so that an ocean does not take minutes. */

import { findEnsemble } from '../ensemble/ensembleWind';
import { waitForAll } from '../weather/bestWind';
import type { EnsembleSearch, EnsembleSize } from './engine';

/** More than this only for the water near the known route. A minute at 10 megabits per second. */
const LARGE_DOWNLOAD_BYTES = 75_000_000;
const LARGE = 'The whole area would be a large download.';
const NEAR_ONLY =
  'The ensemble is loaded only near the best route. Ways that are further out are not compared.';

export async function offerEnsemble(search: EnsembleSearch): Promise<EnsembleSize> {
  const { area, nearArea, span } = search;
  const nowUnixS = Date.now() / 1000;
  const {
    done: [whole],
    failures: [reason = LARGE],
  } = await waitForAll([findEnsemble(area, span, nowUnixS)]);
  if (whole && whole.downloadBytes <= LARGE_DOWNLOAD_BYTES) return sizeOf(whole, area);
  const near = await findEnsemble(nearArea, span, nowUnixS);
  // Tiles are large, so a smaller area can need the same ones.
  if (whole && whole.downloadBytes <= near.downloadBytes) return sizeOf(whole, area);
  const size = sizeOf(near, nearArea);
  return { ...size, notices: [...size.notices, reason, NEAR_ONLY] };

  function sizeOf(
    { downloadBytes, runTimeUnixS, notices }: Awaited<ReturnType<typeof findEnsemble>>,
    loadedArea: EnsembleSize['area'],
  ): EnsembleSize {
    return { area: loadedArea, span, downloadBytes, runTimeUnixS, notices };
  }
}
