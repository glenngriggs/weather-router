from datetime import UTC, datetime

import numpy as np
import pytest
import zarr
from zarr.storage import MemoryStore

from weather_router_wind.box import Box
from weather_router_wind.older_hrrr import fetch_older_hrrr
from weather_router_wind.series import HRRR_GRID, grid_coordinates
from weather_router_wind.wind_file import Crop

RUN_TIME = datetime(2023, 7, 15, 18, tzinfo=UTC)
CHICAGO = Box(42.2, -87.7, 42.3, -87.6)
URL = "https://example.org/hrrr"


@pytest.fixture
def archive() -> zarr.Group:
    """Two runs on the real grid. The wind is the row, counted from the south, plus the hour."""
    lat_deg, _ = grid_coordinates(HRRR_GRID)
    group = zarr.open_group(MemoryStore(), mode="w")
    run_unix_s = int(RUN_TIME.timestamp())
    group.create_array("init_time", data=np.array([run_unix_s - 21600, run_unix_s]))
    group.create_array("lead_time", data=np.arange(49.0) * 3600)
    group.create_array("latitude", data=lat_deg[::-1])
    shape = (2, 49, HRRR_GRID.model_rows, HRRR_GRID.model_columns)
    for name, sign in (("wind_u_10m", 1), ("wind_v_10m", -1)):
        # Only the part around the box is written. The rest reads as missing.
        array = group.create_array(
            name, shape=shape, chunks=(1, 49, 100, 100), dtype="f4", fill_value=np.nan
        )
        rows = np.arange(600, 800)[::-1, np.newaxis] / 10
        hours = np.arange(49)[:, np.newaxis, np.newaxis]
        columns = slice(1100, 1200)
        array[1, :, slice(1059 - 800, 1059 - 600), columns] = np.broadcast_to(
            sign * (rows + hours / 10), (49, 200, 100)
        )
    return group


def test_rows_are_turned_so_that_the_south_comes_first(archive: zarr.Group) -> None:
    wind = fetch_older_hrrr((archive, URL), RUN_TIME, CHICAGO)

    assert isinstance(wind.crop, Crop)
    expected = (wind.crop.first_row + np.arange(wind.crop.rows)) / 10
    np.testing.assert_allclose(wind.wind_u_m_per_s[0, :, 0], expected, atol=1e-4)
    np.testing.assert_allclose(wind.wind_v_m_per_s[48, :, 0], -expected - 4.8, atol=1e-4)
    assert wind.valid_times_unix_s[-1] == wind.run_time_unix_s + 48 * 3600


def test_a_run_with_holes_is_refused(archive: zarr.Group) -> None:
    with pytest.raises(ValueError, match="has holes"):
        fetch_older_hrrr((archive, URL), RUN_TIME.replace(hour=12), CHICAGO)


def test_a_run_that_is_not_there_is_refused(archive: zarr.Group) -> None:
    with pytest.raises(ValueError, match="has 0 runs"):
        fetch_older_hrrr((archive, URL), RUN_TIME.replace(hour=6), CHICAGO)
