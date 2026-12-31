"""Decodes one GRIB message with ecCodes and describes its grid the way the wind file does."""

import math
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime

import eccodes
import numpy as np

from weather_router_wind.wind_file import (
    FloatArray,
    Grid,
    LambertGrid,
    LatLonGrid,
    RotatedLatLonGrid,
    WindAxes,
)

# By the short name ecCodes gives. All other fields that we read are wind.
WAVE_UNITS = {"swh": "m", "perpw": "s", "dirpw": "Degree true"}
WIND_UNITS = "m s**-1"
# GRIB stores angles in millionths of a degree, so more decimals are only float noise.
ANGLE_DECIMALS = 6


@dataclass(frozen=True)
class Field:
    """One variable at one time on the whole model grid, with NaN for missing."""

    name: str
    run_time: datetime
    valid_time: datetime
    wind_axes: WindAxes
    grid: Grid
    values: FloatArray


def decode_field(message: bytes) -> Field:
    with _open_message(message) as handle:
        units = eccodes.codes_get(handle, "units")
        name = eccodes.codes_get(handle, "shortName")
        expected_units = WAVE_UNITS.get(name, WIND_UNITS)
        if units != expected_units:
            raise ValueError(f"{name} is in {units}, but it should be in {expected_units}.")
        values = eccodes.codes_get_values(handle)
        values[values == eccodes.codes_get(handle, "missingValue")] = np.nan
        grid = _read_grid(handle)
        return Field(
            name=name,
            run_time=_read_time(handle, "dataDate", "dataTime"),
            valid_time=_read_time(handle, "validityDate", "validityTime"),
            wind_axes="grid" if eccodes.codes_get(handle, "uvRelativeToGrid") else "true_north",
            grid=grid,
            values=values.reshape(grid.model_rows, grid.model_columns),
        )


def split_messages(content: bytes) -> Iterator[bytes]:
    """Return the GRIB messages of a file one by one."""
    start = 0
    while start < len(content):
        # A GRIB 2 message gives its length in bytes 8 to 15.
        length = int.from_bytes(content[start + 8 : start + 16], "big")
        if not content.startswith(b"GRIB", start) or not 0 < length <= len(content) - start:
            raise ValueError(f"The file is damaged: no whole GRIB message at byte {start}.")
        yield content[start : start + length]
        start += length


def decode_coordinates(message: bytes) -> tuple[FloatArray, FloatArray]:
    """Return latitude and longitude in degrees for each row and column of the whole grid."""
    with _open_message(message) as handle:
        shape = eccodes.codes_get(handle, "Nj"), eccodes.codes_get(handle, "Ni")
        lat_deg = eccodes.codes_get_array(handle, "latitudes").reshape(shape)
        lon_deg = eccodes.codes_get_array(handle, "longitudes").reshape(shape)
        return lat_deg, lon_deg


@contextmanager
def _open_message(message: bytes) -> Iterator[int]:
    if not (message.startswith(b"GRIB") and message.endswith(b"7777")):
        raise ValueError(f"These {len(message)} bytes are not one whole GRIB message.")
    handle = eccodes.codes_new_from_message(message)
    try:
        yield handle
    finally:
        eccodes.codes_release(handle)


def _read_time(handle: int, date_key: str, time_key: str) -> datetime:
    date = eccodes.codes_get(handle, date_key)
    hour_minute = eccodes.codes_get(handle, time_key)
    return datetime.strptime(f"{date}{hour_minute:04d}", "%Y%m%d%H%M").replace(tzinfo=UTC)


def _read_grid(handle: int) -> Grid:
    # The wind file has rows of points that run east, so other orders would be read wrongly.
    _require(handle, "iScansNegatively", 0)
    _require(handle, "jPointsAreConsecutive", 0)
    _require(handle, "alternativeRowScanning", 0)
    grid_type = eccodes.codes_get(handle, "gridType")
    if grid_type == "regular_ll":
        return _read_lat_lon_grid(handle)
    if grid_type == "rotated_ll":
        return _read_rotated_lat_lon_grid(handle)
    if grid_type == "lambert":
        return _read_lambert_grid(handle)
    raise ValueError(f"The wind file has no grid of type {grid_type}.")


def _read_lat_lon_grid(handle: int) -> LatLonGrid:
    columns = eccodes.codes_get(handle, "Ni")
    lon_step_deg = eccodes.codes_get(handle, "iDirectionIncrementInDegrees")
    return LatLonGrid(
        first_lat_deg=eccodes.codes_get(handle, "latitudeOfFirstGridPointInDegrees"),
        lat_step_deg=_read_lat_step_deg(handle),
        first_lon_deg=_read_lon_deg(handle, "longitudeOfFirstGridPointInDegrees"),
        lon_step_deg=lon_step_deg,
        model_rows=eccodes.codes_get(handle, "Nj"),
        model_columns=columns,
        wraps=math.isclose(columns * lon_step_deg, 360),
    )


def _read_rotated_lat_lon_grid(handle: int) -> RotatedLatLonGrid:
    _require(handle, "angleOfRotationInDegrees", 0)
    return RotatedLatLonGrid(
        south_pole_lat_deg=eccodes.codes_get(handle, "latitudeOfSouthernPoleInDegrees"),
        south_pole_lon_deg=_read_lon_deg(handle, "longitudeOfSouthernPoleInDegrees"),
        first_lat_deg=eccodes.codes_get(handle, "latitudeOfFirstGridPointInDegrees"),
        lat_step_deg=_read_lat_step_deg(handle),
        first_lon_deg=_read_lon_deg(handle, "longitudeOfFirstGridPointInDegrees"),
        lon_step_deg=eccodes.codes_get(handle, "iDirectionIncrementInDegrees"),
        model_rows=eccodes.codes_get(handle, "Nj"),
        model_columns=eccodes.codes_get(handle, "Ni"),
    )


def _read_lambert_grid(handle: int) -> LambertGrid:
    # The wind file describes a cone that touches the earth once, with square cells going north.
    tangent_lat_deg = eccodes.codes_get(handle, "Latin1InDegrees")
    step_m = eccodes.codes_get(handle, "DxInMetres")
    _require(handle, "Latin2InDegrees", tangent_lat_deg)
    _require(handle, "DyInMetres", step_m)
    _require(handle, "jScansPositively", 1)
    return LambertGrid(
        earth_radius_m=eccodes.codes_get(handle, "radius"),
        tangent_lat_deg=tangent_lat_deg,
        central_lon_deg=_read_lon_deg(handle, "LoVInDegrees"),
        first_lat_deg=eccodes.codes_get(handle, "latitudeOfFirstGridPointInDegrees"),
        first_lon_deg=_read_lon_deg(handle, "longitudeOfFirstGridPointInDegrees"),
        step_m=step_m,
        model_rows=eccodes.codes_get(handle, "Ny"),
        model_columns=eccodes.codes_get(handle, "Nx"),
    )


def _read_lat_step_deg(handle: int) -> float:
    step_deg: float = eccodes.codes_get(handle, "jDirectionIncrementInDegrees")
    return step_deg if eccodes.codes_get(handle, "jScansPositively") else -step_deg


def _read_lon_deg(handle: int, key: str) -> float:
    """Return a longitude from -180 up to 180, since GRIB files count from 0 to 360."""
    lon_deg: float = eccodes.codes_get(handle, key)
    return round((lon_deg + 180) % 360 - 180, ANGLE_DECIMALS)


def _require(handle: int, key: str, expected: float) -> None:
    value = eccodes.codes_get(handle, key)
    if value != expected:
        raise ValueError(f"The wind file cannot describe a grid with {key} = {value}.")
