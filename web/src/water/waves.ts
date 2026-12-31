/** Loads the waves for a passage. */

import type { LoadedWind } from '../weather/bestWind';
import type { LatLonBox } from '../weather/cropping';
import { ECMWF_WAVES, ECMWF_WAVES_OCEAN } from '../weather/openMeteoModels';
import { isOnGreatLakes } from './coastalModels';
import { LAKE_WAVES, loadLakeWaves } from './lakeWaves';
import { loadOpenMeteoWater } from './openMeteoWater';

/** From one comparison with NOAA's lake model GLWU on 2026-12-31, see docs/WIND_FILE.md. */
const LAKES_NOTICE =
  'Waves on the Great Lakes come from ECMWF, which is made for oceans. In a check against NOAA, waves over 3 feet were more than a foot too low. Expect rougher water.';
const AFTER_THE_END = 'After that the route is worked out for flat water.';
const NOTHING_NOTICE =
  'No waves are known for this area at that time. The route is worked out for flat water.';
const LAKES_ONLY = `Outside ${LAKE_WAVES} the route is worked out for flat water.`;

/** On the Great Lakes NOAA's own model comes first, and ECMWF is what is left. */
export async function loadWaves(
  area: LatLonBox,
  fromUnixS: number,
  untilUnixS: number,
): Promise<LoadedWind> {
  const span = { fromUnixS, untilUnixS };
  const lakes = isOnGreatLakes(area) ? await loadLakeWaves(area, span) : null;
  const ecmwf = await loadOpenMeteoWater(
    [ECMWF_WAVES, ECMWF_WAVES_OCEAN],
    area,
    span,
    lakes?.files.length === 0 ? [LAKES_NOTICE] : [],
    AFTER_THE_END,
  );
  const files = [...(lakes?.files ?? []), ...ecmwf.files];
  return {
    files,
    runs: [...(lakes?.runs ?? []), ...ecmwf.runs],
    notices: [
      ...(lakes?.notices ?? []),
      ...ecmwf.notices,
      ...(files.length === 0 ? [NOTHING_NOTICE] : []),
      ...(lakes?.files.length && ecmwf.files.length === 0 ? [LAKES_ONLY] : []),
    ],
  };
}
