from datetime import UTC, datetime

import numpy as np
import pytest
from fakes import LAMBERT_COLUMNS, LAMBERT_KEYS, LAMBERT_ROWS, grib_message

from weather_router_wind import download, lake_waves
from weather_router_wind.box import Box
from weather_router_wind.download import MissingFileError
from weather_router_wind.lake_waves import (
    KEPT_HOURS,
    cut_to_lake,
    decode_run,
    fetch_lake_waves,
    newest_run,
    wave_variables,
)

RUN_TIME = datetime(2026, 12, 31, 7, tzinfo=UTC)
RUN_TIME_UNIX_S = 1798700400
GRID = LAMBERT_KEYS | {"uvRelativeToGrid": 0}


def run_content(hours: tuple[int, ...]) -> bytes:
    """Waves from the west, 1 m high and 0.01 m higher every hour, with one point on land."""
    shape = (LAMBERT_ROWS, LAMBERT_COLUMNS)
    content = b""
    for hour in hours:
        for name, value in (("swh", 1 + hour / 100), ("perpw", 4.0), ("dirpw", 270.0)):
            values = np.full(shape, value)
            values[0, 0] = np.nan
            content += grib_message(name, RUN_TIME, hour, GRID, values)
    return content


def test_waves_from_the_west_travel_east() -> None:
    run = decode_run(RUN_TIME, "https://example.org/", run_content(KEPT_HOURS))
    waves = cut_to_lake(run, Box(42.0, -88.0, 42.1, -87.9))
    # Hourly for two days, then every 3 hours up to 5 days.
    hours = [(time - RUN_TIME_UNIX_S) // 3600 for time in waves.valid_times_unix_s]
    assert hours[:2] + hours[47:51] + hours[-1:] == [0, 1, 47, 48, 51, 54, 120]
    np.testing.assert_allclose(waves.height_m[-1, 1, 1], 2.2, atol=0.001)
    np.testing.assert_allclose(waves.east_m[-1, 1, 1], 2.2, atol=0.001)
    np.testing.assert_allclose(waves.north_m[-1, 1, 1], 0, atol=0.001)
    for values in (waves.height_m, waves.period_s, waves.east_m, waves.north_m):
        assert np.isnan(values[:, 0, 0]).all()


def test_flat_water_has_no_arrow_but_is_not_land() -> None:
    height, period, east, north = wave_variables(
        np.array([0.0, 0.5]), np.array([1.2, 2.0]), np.array([np.nan, np.nan])
    )
    np.testing.assert_array_equal([height[0], period[0], east[0], north[0]], [0, 1.2, 0, 0])
    assert np.isnan([height[1], period[1], east[1], north[1]]).all()


def test_waves_from_the_south_travel_north() -> None:
    _, _, east, north = wave_variables(np.array([2.0]), np.array([4.0]), np.array([180.0]))
    np.testing.assert_allclose([east[0], north[0]], [0, 2], atol=1e-9)


def test_run_without_any_waves_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    ice = np.full((LAMBERT_ROWS, LAMBERT_COLUMNS), np.nan)
    content = b"".join(
        grib_message(name, RUN_TIME, hour, GRID, ice)
        for hour in KEPT_HOURS
        for name in ("swh", "perpw", "dirpw")
    )
    monkeypatch.setattr(download, "read_file", lambda url: content)
    monkeypatch.setattr(lake_waves, "LAKES", {"michigan": Box(42.0, -88.0, 42.1, -87.9)})
    with pytest.raises(ValueError, match="have no values"):
        fetch_lake_waves(RUN_TIME)


def test_run_without_all_hours_is_refused() -> None:
    with pytest.raises(ValueError, match="lack 3 fields"):
        decode_run(RUN_TIME, "https://example.org/", run_content(KEPT_HOURS[:-1]))


def test_old_runs_are_not_used(monkeypatch: pytest.MonkeyPatch) -> None:
    asked = []

    def read_file(url: str) -> bytes:
        asked.append(url.rpartition("prod/")[2])
        if url.endswith("t07z.grib2.idx"):
            return b"2850:1:d=2026123107:SWDIR:3 in sequence:96 hour fcst:"
        raise MissingFileError(f"{url} answered 404 Not Found.")

    monkeypatch.setattr(download, "read_file", read_file)
    with pytest.raises(ValueError, match="no complete lake wave run from the last 24 hours"):
        newest_run(datetime(2026, 12, 31, 8, 40, tzinfo=UTC))
    assert asked == [
        f"glwu.{day}/glwu.grlc_2p5km.t{hour}z.grib2.idx"
        for day, hour in (
            ("20261231", "07"),
            ("20261231", "01"),
            ("20261230", "19"),
            ("20261230", "13"),
        )
    ]
