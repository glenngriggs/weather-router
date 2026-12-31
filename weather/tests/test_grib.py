from datetime import UTC, datetime

import numpy as np
import pytest
from fakes import (
    GLOBE_COLUMNS,
    GLOBE_KEYS,
    GLOBE_ROWS,
    LAMBERT_COLUMNS,
    LAMBERT_KEYS,
    LAMBERT_ROWS,
    grib_message,
)

from weather_router_wind.grib import decode_field, split_messages
from weather_router_wind.wind_file import LambertGrid, LatLonGrid

RUN_TIME = datetime(2026, 12, 30, 12, tzinfo=UTC)


@pytest.mark.parametrize(("flag", "wind_axes"), [(1, "grid"), (0, "true_north")])
def test_wind_axes_come_from_the_flag_in_the_message(flag: int, wind_axes: str) -> None:
    grid = LAMBERT_KEYS | {"uvRelativeToGrid": flag}
    values = np.zeros((LAMBERT_ROWS, LAMBERT_COLUMNS))
    assert decode_field(grib_message("10u", RUN_TIME, 6, grid, values)).wind_axes == wind_axes


def test_grid_comes_from_the_message() -> None:
    lambert = np.zeros((LAMBERT_ROWS, LAMBERT_COLUMNS))
    assert decode_field(grib_message("10u", RUN_TIME, 6, LAMBERT_KEYS, lambert)).grid == (
        LambertGrid(
            earth_radius_m=6371229,
            tangent_lat_deg=38.5,
            central_lon_deg=-97.5,
            first_lat_deg=42,
            first_lon_deg=-88,
            step_m=3000,
            model_rows=LAMBERT_ROWS,
            model_columns=LAMBERT_COLUMNS,
        )
    )
    globe = np.zeros((GLOBE_ROWS, GLOBE_COLUMNS))
    assert decode_field(grib_message("10u", RUN_TIME, 6, GLOBE_KEYS, globe)).grid == LatLonGrid(
        first_lat_deg=90,
        lat_step_deg=-10,
        first_lon_deg=-180,
        lon_step_deg=10,
        model_rows=GLOBE_ROWS,
        model_columns=GLOBE_COLUMNS,
        wraps=True,
    )


def test_missing_values_become_nan() -> None:
    values = np.arange(LAMBERT_ROWS * LAMBERT_COLUMNS, dtype=float).reshape(LAMBERT_ROWS, -1) / 100
    values[2, 3] = np.nan
    decoded = decode_field(grib_message("10u", RUN_TIME, 6, LAMBERT_KEYS, values)).values
    np.testing.assert_allclose(decoded, values, atol=0.001)


def test_other_units_are_refused() -> None:
    temperature = grib_message("2t", RUN_TIME, 6, GLOBE_KEYS, np.full((19, 36), 280.0))
    with pytest.raises(ValueError, match=r"2t is in K, but it should be in m s\*\*-1"):
        decode_field(temperature)


def test_cut_off_message_is_refused() -> None:
    message = grib_message("10u", RUN_TIME, 6, GLOBE_KEYS, np.zeros((19, 36)))
    with pytest.raises(ValueError, match="not one whole GRIB message"):
        decode_field(message[:-10])


@pytest.mark.parametrize("extra", [b"\n", b"GRIB", b"GRIB" + bytes(12)])
def test_bytes_that_are_no_whole_message_are_refused(extra: bytes) -> None:
    with pytest.raises(ValueError, match="no whole GRIB message"):
        list(split_messages(extra))


@pytest.mark.parametrize(
    "order", ["iScansNegatively", "jPointsAreConsecutive", "alternativeRowScanning"]
)
def test_other_orders_of_points_are_refused(order: str) -> None:
    values = np.zeros((LAMBERT_ROWS, LAMBERT_COLUMNS))
    with pytest.raises(ValueError, match=order):
        decode_field(grib_message("10u", RUN_TIME, 6, LAMBERT_KEYS | {order: 1}, values))
