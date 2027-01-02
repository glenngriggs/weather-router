import type { Grid, LatLonGrid, WindAxes } from './windFile';

/** Forecast hours every `everyHours`, from the end of the block before it up to `untilHour`. */
interface HourBlock {
  untilHour: number;
  everyHours: number;
}

/** What a model gives, with the names of its variables in the bucket. */
export type StoredVariables =
  | { kind: 'wind_u_v'; names: [u: string, v: string] }
  | { kind: 'wind_speed_direction'; names: [speed: string, direction: string] }
  | { kind: 'current'; names: [u: string, v: string] }
  | { kind: 'waves'; names: [height: string, period: string, direction: string] };

export interface OpenMeteoModel {
  name: string;
  /** Folder name in the bucket. */
  folder: string;
  variables: StoredVariables;
  gust?: string;
  /** Between these two hours of a run there is wind but no gust. Both of them still have one. */
  gustGap?: { fromHour: number; untilHour: number };
  /** Set if the gusts are for one moment. They are then raised to this many times the wind. */
  leastGustFactor?: number;
  /** Set to take the steady habits of HRRR out of its wind. */
  correctsHabits?: boolean;
  /** What the sailor should know when this model is used. */
  notice?: string;
  windAxes: WindAxes;
  grid: Grid;
  /** Set if `grid` takes only some rows and columns of what is stored. */
  thinning?: { everyCells: number; storedRows: number; storedColumns: number };
  /** Points to read beyond the box on each side. */
  marginCells: number;
  /** Counted from the start of the run. 0 if left out. */
  firstHour?: number;
  /**
   * When the newest run is older than this, a newer one is late. It is the time between two runs
   * and the longest that one took to arrive in the bucket from 2026-12-29 to 31, and an hour more.
   */
  oldAfterHours: number;
  hourBlocks: (runHourUtc: number) => HourBlock[];
}

const U_V: StoredVariables = {
  kind: 'wind_u_v',
  names: ['wind_u_component_10m', 'wind_v_component_10m'],
};
const SPEED_DIRECTION: StoredVariables = {
  kind: 'wind_speed_direction',
  names: ['wind_speed_10m', 'wind_direction_10m'],
};
const CURRENT: StoredVariables = {
  kind: 'current',
  names: ['ocean_u_current', 'ocean_v_current'],
};
/** `wave_period` in the bucket is the mean period. We want the period of the highest waves. */
const WAVES: StoredVariables = {
  kind: 'waves',
  names: ['wave_height', 'wave_peak_period', 'wave_direction'],
};
const GUST = 'wind_gusts_10m';

/**
 * Peak gust over mean wind on open water. Two sources agree:
 * - 67 readings of NDBC buoys in 19 storms from 1991 to 2000 had 1.29 on average (Hsu, Mariners
 *   Weather Log, fall 2002, https://vos.noaa.gov/MWL/fall_02/Gust.pdf).
 * - 1.30 for the 3 second gust in an hour, more than 20 km offshore. Where the wind comes ashore
 *   it is 1.45 (Harper, Kepert and Ginger, WMO/TD-No. 1555, 2010, table 1.1).
 * On 2026-12-31 the buoys had 1.29 to 1.33, HRRR 1.08 to 1.14 and RRFS 1.10.
 */
const OPEN_WATER_GUST_FACTOR = 1.3;
const RAISED_GUST_NOTICE = `HRRR and RRFS give the gust of one moment, which over water is often hardly more than the wind. We raise their gusts to at least ${OPEN_WATER_GUST_FACTOR} times the wind, as buoys measure them on open water. Near shore and in squalls they can be stronger.`;
const RAISED_GUST = {
  gust: GUST,
  leastGustFactor: OPEN_WATER_GUST_FACTOR,
  notice: RAISED_GUST_NOTICE,
};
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
const QUARTER_DEGREE: LatLonGrid = {
  kind: 'lat_lon',
  first_lat_deg: -90,
  lat_step_deg: 0.25,
  first_lon_deg: -180,
  lon_step_deg: 0.25,
  model_rows: 721,
  model_columns: 1440,
  wraps: true,
};

/** Source: the crs_wkt in the bucket. Rows run from south to north. */
const COPERNICUS_12TH_DEGREE: Grid = {
  kind: 'lat_lon',
  first_lat_deg: -80,
  lat_step_deg: 1 / 12,
  first_lon_deg: -180,
  lon_step_deg: 1 / 12,
  model_rows: 2041,
  model_columns: 4320,
  wraps: true,
};

const ECMWF_HOUR_BLOCKS = (runHourUtc: number): HourBlock[] => [
  { untilHour: 90, everyHours: 1 },
  { untilHour: 144, everyHours: 3 },
  ...longEcmwfRun(runHourUtc),
];
const ECMWF_COARSE_HOUR_BLOCKS = (runHourUtc: number): HourBlock[] => [
  { untilHour: 144, everyHours: 3 },
  ...longEcmwfRun(runHourUtc),
];

/** Only the runs from 00 and 12 UTC go on after 6 days. */
function longEcmwfRun(runHourUtc: number): HourBlock[] {
  return runHourUtc % 12 === 0 ? [{ untilHour: 360, everyHours: 6 }] : [];
}

export const HRRR: OpenMeteoModel = {
  name: 'HRRR',
  folder: 'ncep_hrrr_conus',
  variables: U_V,
  ...RAISED_GUST,
  windAxes: 'grid',
  grid: CONUS_3_KM,
  marginCells: ROUNDING_MARGIN_CELLS,
  oldAfterHours: 7,
  hourBlocks: (runHourUtc) => [{ untilHour: runHourUtc % 6 === 0 ? 48 : 18, everyHours: 1 }],
};

/** The backtest and the check against buoys read `HRRR`, so they always get the raw wind. */
export const CORRECTED_HRRR: OpenMeteoModel = { ...HRRR, correctsHabits: true };

/** Open-Meteo has already turned RRFS wind to true north. Turning it again would be wrong. */
export const RRFS: OpenMeteoModel = {
  name: 'RRFS',
  folder: 'ncep_rrfs_conus',
  variables: SPEED_DIRECTION,
  ...RAISED_GUST,
  windAxes: 'true_north',
  grid: CONUS_3_KM,
  marginCells: ROUNDING_MARGIN_CELLS,
  oldAfterHours: 18,
  hourBlocks: () => [{ untilHour: 84, everyHours: 1 }],
};

export const RRFS_13_KM: OpenMeteoModel = {
  name: 'RRFS 13 km',
  folder: 'ncep_rrfs_north_america',
  variables: SPEED_DIRECTION,
  ...RAISED_GUST,
  windAxes: 'true_north',
  grid: NORTH_AMERICA_13_KM,
  marginCells: FADE_MARGIN_CELLS,
  oldAfterHours: 17,
  hourBlocks: () => [{ untilHour: 84, everyHours: 1 }],
};

export const ECMWF: OpenMeteoModel = {
  name: 'ECMWF',
  folder: 'ecmwf_ifs',
  variables: U_V,
  gust: GUST,
  windAxes: 'true_north',
  grid: ECMWF_O1280,
  marginCells: ROUNDING_MARGIN_CELLS,
  oldAfterHours: 15,
  hourBlocks: ECMWF_HOUR_BLOCKS,
};

/**
 * ECMWF every 3 hours on a coarser grid, for oceans. All hours of the fine grid from the West
 * Coast to Hawaii would be a download of about 100 MB. Its grid is stored like the AIFS one. ECMWF
 * has another name for the gusts from hour 93 to 144, and the bucket does not have those.
 */
export const ECMWF_OCEAN: OpenMeteoModel = {
  name: 'ECMWF',
  folder: 'ecmwf_ifs025',
  variables: U_V,
  gust: GUST,
  gustGap: { fromHour: 90, untilHour: 150 },
  notice:
    'This passage is long, so ECMWF wind comes from its coarser grid. Until hour 90 of the forecast its gusts cover only the last of every 3 hours, so real gusts can be stronger. From hour 90 to 144 it has no gusts.',
  windAxes: 'true_north',
  grid: QUARTER_DEGREE,
  marginCells: ROUNDING_MARGIN_CELLS,
  oldAfterHours: 16,
  hourBlocks: ECMWF_COARSE_HOUR_BLOCKS,
};

export const GFS: OpenMeteoModel = {
  name: 'GFS',
  folder: 'ncep_gfs013',
  variables: U_V,
  windAxes: 'true_north',
  grid: GFS_13_KM,
  marginCells: ROUNDING_MARGIN_CELLS,
  oldAfterHours: 13,
  hourBlocks: () => [
    { untilHour: 120, everyHours: 1 },
    { untilHour: 384, everyHours: 3 },
  ],
};

export const AIFS: OpenMeteoModel = {
  name: 'AIFS',
  folder: 'ecmwf_aifs025_single',
  variables: U_V,
  windAxes: 'true_north',
  grid: QUARTER_DEGREE,
  marginCells: ROUNDING_MARGIN_CELLS,
  oldAfterHours: 13,
  hourBlocks: () => [{ untilHour: 360, everyHours: 6 }],
};

/**
 * The surface current with tide and wave drift in it. A run starts with the day before it.
 * Source: MfWaveDownload.swift in the Open-Meteo code and the files of 2026-12-30.
 */
export const GLOBAL_CURRENT: OpenMeteoModel = {
  name: 'Copernicus current',
  folder: 'meteofrance_currents',
  variables: CURRENT,
  windAxes: 'true_north',
  grid: COPERNICUS_12TH_DEGREE,
  marginCells: ROUNDING_MARGIN_CELLS,
  firstHour: -24,
  oldAfterHours: 38,
  hourBlocks: () => [{ untilHour: 239, everyHours: 1 }],
};

/**
 * Every third row and column, for oceans. All rows from California to Hawaii would be a
 * download of about 120 MB. Ocean currents are wider than the 15 miles between these points.
 */
export const GLOBAL_CURRENT_OCEAN: OpenMeteoModel = {
  ...GLOBAL_CURRENT,
  notice: 'This passage is long, so only every third point of the global current is used.',
  grid: { ...QUARTER_DEGREE, first_lat_deg: -80, model_rows: 681 },
  thinning: { everyCells: 3, storedRows: 2041, storedColumns: 4320 },
};

export const ECMWF_WAVES: OpenMeteoModel = {
  name: 'ECMWF waves',
  folder: 'ecmwf_wam',
  variables: WAVES,
  windAxes: 'true_north',
  grid: ECMWF_O1280,
  marginCells: ROUNDING_MARGIN_CELLS,
  oldAfterHours: 14,
  hourBlocks: ECMWF_HOUR_BLOCKS,
};

export const ECMWF_WAVES_OCEAN: OpenMeteoModel = {
  name: 'ECMWF waves',
  folder: 'ecmwf_wam025',
  variables: WAVES,
  notice: 'This passage is long, so ECMWF waves come from its coarser grid, every 3 hours.',
  windAxes: 'true_north',
  grid: QUARTER_DEGREE,
  marginCells: ROUNDING_MARGIN_CELLS,
  oldAfterHours: 15,
  hourBlocks: ECMWF_COARSE_HOUR_BLOCKS,
};

/** The forecast hours a finished run has, counted from the run time. */
export function expectedHours(model: OpenMeteoModel, runHourUtc: number): number[] {
  let last = model.firstHour ?? 0;
  const hours = [last];
  for (const { untilHour, everyHours } of model.hourBlocks(runHourUtc)) {
    while (last < untilHour) hours.push((last += everyHours));
  }
  return hours;
}
