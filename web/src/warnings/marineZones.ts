/** The sea areas that the National Weather Service forecasts and warns for. */

import { areaOf, type Area } from '../geometry';
import type { LatLonBox } from '../weather/cropping';
import { queryLayer } from './mapService';

export interface MarineZone {
  /** Such as ANZ235. */
  id: string;
  name: string;
  /** Offshore zones have a text forecast, but no warnings in the alerts feed. */
  isOffshore: boolean;
  area: Area;
}

const ZONE_MAP = 'static/rest/services/nws_reference_maps/nws_reference_map/MapServer/';
const WHAT = 'The map of the warning zones';
const COASTAL_LAYER = 5;
const OFFSHORE_LAYER = 6;
/** A third of a mile. Small next to the distance at which a warning counts as near. */
const SHAPE_TOLERANCE_DEG = '0.005';
const SHAPE_DECIMALS = '3';

export interface ZoneMap {
  /** All zones that reach into the box. */
  zones: MarineZone[];
  /** The zones of the whole country. */
  allIds: Set<string>;
}

export async function loadZoneMap(box: LatLonBox): Promise<ZoneMap> {
  const layers = [COASTAL_LAYER, OFFSHORE_LAYER];
  const [zones, ids] = await Promise.all([
    Promise.all(
      layers.flatMap((layer) => splitAtDateLine(box).map((part) => loadLayer(layer, part))),
    ),
    Promise.all(layers.map(loadIds)),
  ]);
  return {
    // A zone on the date line comes with both parts of the box.
    zones: [...new Map(zones.flat().map((zone) => [zone.id, zone])).values()],
    allIds: new Set(ids.flat()),
  };
}

/** The forecast for a zone, for a person to read. */
export function zoneUrl(id: string): string {
  return `https://forecast.weather.gov/shmrn.php?mz=${id}`;
}

/** The map service only understands boxes whose west side is the smaller number. */
function splitAtDateLine(box: LatLonBox): LatLonBox[] {
  if (box.westDeg <= box.eastDeg) return [box];
  return [
    { ...box, eastDeg: 180 },
    { ...box, westDeg: -180 },
  ];
}

/**
 * No zone in the box means that no US service covers it, but only if the layer has zones at
 * all. The ids of both layers are 2.5 kB.
 */
async function loadIds(layer: number): Promise<string[]> {
  const features = await queryLayer<{ id: string }>(`${ZONE_MAP}${layer}`, WHAT, {
    outFields: 'id',
    returnGeometry: 'false',
  });
  if (features.length === 0) throw new Error(`${WHAT} could not be loaded. It came empty.`);
  return features.map(({ properties }) => properties.id);
}

async function loadLayer(layer: number, box: LatLonBox): Promise<MarineZone[]> {
  const features = await queryLayer<{ id: string; name: string }>(`${ZONE_MAP}${layer}`, WHAT, {
    outFields: 'id,name',
    geometry: [box.westDeg, box.southDeg, box.eastDeg, box.northDeg].join(),
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    maxAllowableOffset: SHAPE_TOLERANCE_DEG,
    geometryPrecision: SHAPE_DECIMALS,
  });
  return features.map(({ properties: { id, name }, geometry }) => ({
    id,
    name,
    isOffshore: layer === OFFSHORE_LAYER,
    area: areaOf(geometry),
  }));
}
