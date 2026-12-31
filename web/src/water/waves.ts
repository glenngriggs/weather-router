/** Loads the waves for a passage. */

import type { LoadedWind } from '../weather/bestWind';
import type { LatLonBox } from '../weather/cropping';
import { ECMWF_WAVES, ECMWF_WAVES_OCEAN } from '../weather/openMeteoModels';
import { isOnGreatLakes } from './coastalModels';
import { loadOpenMeteoWater } from './openMeteoWater';

/** From one comparison with NOAA's lake model GLWU on 2026-12-31, see docs/WIND_FILE.md. */
const LAKES_NOTICE =
  'Waves on the Great Lakes come from ECMWF, which is made for oceans. In a check against NOAA, waves over 3 feet were more than a foot too low. Expect rougher water.';
const AFTER_THE_END = 'After that the route is worked out for flat water.';
const NOTHING_NOTICE =
  'There are no waves for this area at that time. The route is worked out for flat water.';

export async function loadWaves(
  area: LatLonBox,
  fromUnixS: number,
  untilUnixS: number,
): Promise<LoadedWind> {
  const waves = await loadOpenMeteoWater(
    [ECMWF_WAVES, ECMWF_WAVES_OCEAN],
    area,
    { fromUnixS, untilUnixS },
    isOnGreatLakes(area) ? [LAKES_NOTICE] : [],
    AFTER_THE_END,
  );
  if (waves.files.length > 0) return waves;
  return { ...waves, notices: [...waves.notices, NOTHING_NOTICE] };
}
