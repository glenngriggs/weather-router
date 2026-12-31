import type { Grid, ModelName, WindAxes } from './windFile';

/** Forecast hours every `everyHours`, from the end of the block before it up to `untilHour`. */
interface HourBlock {
  untilHour: number;
  everyHours: number;
}

export type WindVariables =
  | { kind: 'u_v'; u: string; v: string }
  | { kind: 'speed_direction'; speed: string; direction: string };

export interface OpenMeteoModel {
  name: ModelName;
  /** Folder name in the bucket. */
  folder: string;
  wind: WindVariables;
  gust: string | null;
  windAxes: WindAxes;
  grid: Grid;
  /** Points to read beyond the box on each side. */
  marginCells: number;
  hourBlocks: (runHourUtc: number) => HourBlock[];
}

const U_V: WindVariables = {
  kind: 'u_v',
  u: 'wind_u_component_10m',
  v: 'wind_v_component_10m',
};
const SPEED_DIRECTION: WindVariables = {
  kind: 'speed_direction',
  speed: 'wind_speed_10m',
  direction: 'wind_direction_10m',
};
const GUST = 'wind_gusts_10m';

/** The points around the box are enough to interpolate. One more covers rounding. */
const ROUNDING_MARGIN_CELLS = 1;
/**
 * RRFS 13 km has corners without data. The engine starts to fade to the next model 30 nautical
 * miles before a missing point, so it has to see that far past the box. A cell is 6.5 miles
 * from north to south, and 5.2 miles from east to west where the grid is narrowest.
 */
const FADE_MARGIN_CELLS = 6;

/**
 * HRRR and RRFS 3 km share this grid. Source: ecCodes on NOAA's own files,
 * hrrr.t12z.wrfsfcf06.grib2 and rrfs.t12z.2dfld.3km.f006.conus.grib2 of 2026-12-30.
 * The crs_wkt in the bucket has the same map and the same corners.
 */
const CONUS_3_KM: Grid = {
  kind: 'lambert',
  earth_radius_m: 6371229,
  tangent_lat_deg: 38.5,
  central_lon_deg: -97.5,
  first_lat_deg: 21.138123,
  first_lon_deg: -122.719528,
  step_m: 3000,
  model_rows: 1059,
  model_columns: 1799,
};

/**
 * Source: ecCodes on rrfs.t12z.2dfld.13km.f006.na.grib2 of 2026-12-30.
 * The crs_wkt in the bucket has the same corners.
 */
const NORTH_AMERICA_13_KM: Grid = {
  kind: 'rotated_lat_lon',
  south_pole_lat_deg: -35,
  south_pole_lon_deg: 247,
  first_lat_deg: -36.9303,
  lat_step_deg: 0.1083,
  first_lon_deg: -61,
  lon_step_deg: 0.1083,
  model_rows: 683,
  model_columns: 1127,
};

/** Source: the crs_wkt in the bucket, "Reduced Gaussian Grid O1280 (ECMWF)". */
const ECMWF_O1280: Grid = { kind: 'reduced_gaussian', n: 1280 };

const GFS_ROWS = 1536;
const GFS_LAT_STEP_DEG = 0.11714935;

/**
 * NOAA's file is a Gaussian grid (N768), so its rows are not quite evenly spaced.
 * Treating them as even is off by 0.0018 degrees (200 m) in the row next to each pole
 * and by less than 0.000003 degrees (0.4 m) between 60 S and 60 N, measured against the
 * latitudes ecCodes gives for gfs.t12z.sfluxgrbf006.grib2 of 2026-12-30.
 * The bucket stores the rows from south to north and starts them at 180 W (its crs_wkt).
 */
const GFS_13_KM: Grid = {
  kind: 'lat_lon',
  first_lat_deg: (-GFS_LAT_STEP_DEG * (GFS_ROWS - 1)) / 2,
  lat_step_deg: GFS_LAT_STEP_DEG,
  first_lon_deg: -180,
  lon_step_deg: 360 / 3072,
  model_rows: GFS_ROWS,
  model_columns: 3072,
  wraps: true,
};

/** Source: the crs_wkt in the bucket. Its rows run from south to north. */
const AIFS_QUARTER_DEGREE: Grid = {
  kind: 'lat_lon',
  first_lat_deg: -90,
  lat_step_deg: 0.25,
  first_lon_deg: -180,
  lon_step_deg: 0.25,
  model_rows: 721,
  model_columns: 1440,
  wraps: true,
};

export const HRRR: OpenMeteoModel = {
  name: 'HRRR',
  folder: 'ncep_hrrr_conus',
  wind: U_V,
  gust: GUST,
  windAxes: 'grid',
  grid: CONUS_3_KM,
  marginCells: ROUNDING_MARGIN_CELLS,
  hourBlocks: (runHourUtc) => [{ untilHour: runHourUtc % 6 === 0 ? 48 : 18, everyHours: 1 }],
};

/** Open-Meteo has already turned RRFS wind to true north. Turning it again would be wrong. */
export const RRFS: OpenMeteoModel = {
  name: 'RRFS',
  folder: 'ncep_rrfs_conus',
  wind: SPEED_DIRECTION,
  gust: GUST,
  windAxes: 'true_north',
  grid: CONUS_3_KM,
  marginCells: ROUNDING_MARGIN_CELLS,
  hourBlocks: () => [{ untilHour: 84, everyHours: 1 }],
};

export const RRFS_13_KM: OpenMeteoModel = {
  name: 'RRFS 13 km',
  folder: 'ncep_rrfs_north_america',
  wind: SPEED_DIRECTION,
  gust: GUST,
  windAxes: 'true_north',
  grid: NORTH_AMERICA_13_KM,
  marginCells: FADE_MARGIN_CELLS,
  hourBlocks: () => [{ untilHour: 84, everyHours: 1 }],
};

export const ECMWF: OpenMeteoModel = {
  name: 'ECMWF',
  folder: 'ecmwf_ifs',
  wind: U_V,
  gust: GUST,
  windAxes: 'true_north',
  grid: ECMWF_O1280,
  marginCells: ROUNDING_MARGIN_CELLS,
  hourBlocks: (runHourUtc) => [
    { untilHour: 90, everyHours: 1 },
    { untilHour: 144, everyHours: 3 },
    ...(runHourUtc % 12 === 0 ? [{ untilHour: 360, everyHours: 6 }] : []),
  ],
};

export const GFS: OpenMeteoModel = {
  name: 'GFS',
  folder: 'ncep_gfs013',
  wind: U_V,
  gust: null,
  windAxes: 'true_north',
  grid: GFS_13_KM,
  marginCells: ROUNDING_MARGIN_CELLS,
  hourBlocks: () => [
    { untilHour: 120, everyHours: 1 },
    { untilHour: 384, everyHours: 3 },
  ],
};

export const AIFS: OpenMeteoModel = {
  name: 'AIFS',
  folder: 'ecmwf_aifs025_single',
  wind: U_V,
  gust: null,
  windAxes: 'true_north',
  grid: AIFS_QUARTER_DEGREE,
  marginCells: ROUNDING_MARGIN_CELLS,
  hourBlocks: () => [{ untilHour: 360, everyHours: 6 }],
};

/** The forecast hours a finished run has, counted from the run time. */
export function expectedHours(model: OpenMeteoModel, runHourUtc: number): number[] {
  const hours = [0];
  let last = 0;
  for (const { untilHour, everyHours } of model.hourBlocks(runHourUtc)) {
    while (last < untilHour) hours.push((last += everyHours));
  }
  return hours;
}
