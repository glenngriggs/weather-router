import type { Feature, Geometry } from 'geojson';
import { fetchJson } from '../fetchJson';

const MAP_SERVICE = 'https://mapservices.weather.noaa.gov/';

/** Everything in one layer of NOAA's map service, in longitude and latitude. */
export async function queryLayer<Properties>(
  layer: string,
  what: string,
  options: Record<string, string> = {},
): Promise<Feature<Geometry, Properties>[]> {
  const query = new URLSearchParams({
    where: '1=1',
    outFields: '*',
    outSR: '4326',
    f: 'geojson',
    ...options,
  });
  const answer = await fetchJson(`${MAP_SERVICE}${layer}/query?${query}`, what);
  const { features, exceededTransferLimit } = answer as {
    features?: Feature<Geometry, Properties>[];
    exceededTransferLimit?: boolean;
  };
  // The service reports its own errors with status 200 and without a list.
  if (!features) throw new Error(`${what} could not be loaded. The map service reported an error.`);
  if (exceededTransferLimit)
    throw new Error(`${what} could not be loaded. Only a part of it came.`);
  return features;
}
