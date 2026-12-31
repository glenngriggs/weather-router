"""Old HRRR forecasts from dynamical.org, which keeps each run in pieces.

NOAA's own archive has the same runs, but one passage would take 300 MB from it instead of 40.
"""

import json
from datetime import datetime, timedelta

import icechunk
import numpy as np
import zarr

from weather_router_wind import download
from weather_router_wind.box import Box, crop_to_box
from weather_router_wind.series import HRRR_GRID, grid_coordinates
from weather_router_wind.wind_file import FloatArray, WindForecast

# They ask to look the address up each time, because it changes with each new version.
RECORD_URL = "https://stac.dynamical.org/noaa-hrrr-forecast-48-hour/collection.json"
LAST_HOUR = 48
HOUR_S = 3600


def open_archive() -> tuple[zarr.Group, str]:
    """Return the archive and its address."""
    record = json.loads(download.read_file(RECORD_URL))
    url = record["assets"]["icechunk-https"]["href"]
    config = icechunk.RepositoryConfig.default()
    config.max_concurrent_requests = 1
    storage = icechunk.http_storage(url, headers={"User-Agent": download.USER_AGENT})
    repository = icechunk.Repository.open(storage, config=config)
    return zarr.open_group(repository.readonly_session("main").store, mode="r"), url


def fetch_older_hrrr(archive: tuple[zarr.Group, str], run_time: datetime, box: Box) -> WindForecast:
    """Return all hours of one run."""
    group, url = archive
    run_unix_s = int(run_time.timestamp())
    runs = np.flatnonzero(_read(group, "init_time") == run_unix_s)
    if len(runs) != 1:
        raise ValueError(f"The HRRR archive has {len(runs)} runs from {run_time}.")
    lead_s = _read(group, "lead_time")
    if not np.array_equal(lead_s, np.arange(LAST_HOUR + 1) * HOUR_S):
        raise ValueError("The HRRR archive no longer has hours 0 to 48.")
    lat_deg, lon_deg = grid_coordinates(HRRR_GRID)
    # The archive starts in the north and our files, like those of NOAA, in the south.
    if not np.allclose(_read(group, "latitude")[::-1], lat_deg, atol=1e-4):
        raise ValueError("The HRRR archive is on another grid now.")
    crop = crop_to_box(HRRR_GRID, lat_deg, lon_deg, box)
    last_row = HRRR_GRID.model_rows - crop.first_row
    rows = slice(last_row - crop.rows, last_row)
    columns = slice(crop.first_column, crop.first_column + crop.columns)

    def read_wind(name: str) -> FloatArray:
        values = _read(group, name, (int(runs[0]), slice(None), rows, columns))
        if np.isnan(values).any():
            raise ValueError(f"The HRRR run from {run_time} has holes.")
        return values[:, ::-1]

    wind_u, wind_v = read_wind("wind_u_10m"), read_wind("wind_v_10m")
    return WindForecast(
        model="HRRR",
        source=url,
        run_time_unix_s=run_unix_s,
        model_last_time_unix_s=int((run_time + timedelta(hours=LAST_HOUR)).timestamp()),
        valid_times_unix_s=[run_unix_s + int(lead) for lead in lead_s],
        wind_axes="grid",
        grid=HRRR_GRID,
        crop=crop,
        wind_u_m_per_s=wind_u,
        wind_v_m_per_s=wind_v,
        # No old gusts are needed, because the boats in the backtest have no limits.
        gust_m_per_s=np.full_like(wind_u, np.nan),
    )


def _read(
    group: zarr.Group, name: str, part: tuple[int | slice, ...] | slice = slice(None)
) -> FloatArray:
    array = group[name]
    if not isinstance(array, zarr.Array):
        raise ValueError(f"The HRRR archive has no {name}.")
    return np.asarray(array[part], dtype=np.float64)
