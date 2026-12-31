"""Writes and unpacks the wind file described in docs/WIND_FILE.md."""

import gzip
import json
import struct
import zlib
from dataclasses import asdict, dataclass, field
from itertools import pairwise
from typing import Any, Literal

import numpy as np
from numpy.typing import NDArray

FloatArray = NDArray[np.float64]
ModelName = Literal["HRRR", "RRFS", "RRFS 13 km", "ECMWF"]
WindAxes = Literal["grid", "true_north"]

MAGIC = b"WIND"
FORMAT_VERSION = 1
MISSING_INTEGER = -32768
LARGEST_INTEGER = 32767
SCALE = 0.01
UNITS = {
    "wind_u": "m/s",
    "wind_v": "m/s",
    "gust": "m/s",
    "current_u": "m/s",
    "current_v": "m/s",
    "wave_height": "m",
    "wave_period": "s",
    "wave_east": "m",
    "wave_north": "m",
}
# The engine interpolates between two rows and two columns.
SMALLEST_CROP_SIDE = 2


@dataclass(frozen=True)
class LatLonGrid:
    kind: Literal["lat_lon"] = field(default="lat_lon", init=False)
    first_lat_deg: float
    lat_step_deg: float
    first_lon_deg: float
    lon_step_deg: float
    model_rows: int
    model_columns: int
    wraps: bool


@dataclass(frozen=True)
class RotatedLatLonGrid:
    kind: Literal["rotated_lat_lon"] = field(default="rotated_lat_lon", init=False)
    south_pole_lat_deg: float
    south_pole_lon_deg: float
    first_lat_deg: float
    lat_step_deg: float
    first_lon_deg: float
    lon_step_deg: float
    model_rows: int
    model_columns: int


@dataclass(frozen=True)
class LambertGrid:
    kind: Literal["lambert"] = field(default="lambert", init=False)
    earth_radius_m: float
    tangent_lat_deg: float
    central_lon_deg: float
    first_lat_deg: float
    first_lon_deg: float
    step_m: float
    model_rows: int
    model_columns: int


@dataclass(frozen=True)
class ReducedGaussianGrid:
    """2n rows from north to south, with fewer points in the rows near the poles."""

    kind: Literal["reduced_gaussian"] = field(default="reduced_gaussian", init=False)
    n: int


Grid = LatLonGrid | RotatedLatLonGrid | LambertGrid


@dataclass(frozen=True)
class Crop:
    """The part of the model grid that is in the file, counted from 0 on the whole grid."""

    first_row: int
    first_column: int
    rows: int
    columns: int

    @property
    def shape(self) -> tuple[int, int]:
        return self.rows, self.columns


@dataclass(frozen=True)
class RowCrop:
    """Neighboring points of one row. They can run past its last point, on to its first."""

    first_point: int
    points: int


@dataclass(frozen=True)
class RowCrops:
    """The part of a reduced grid that is in the file."""

    first_row: int
    row_crops: tuple[RowCrop, ...]

    @property
    def shape(self) -> tuple[int, int]:
        """The rows have different lengths, so the arrays hold all points as one long row."""
        return 1, sum(row.points for row in self.row_crops)


@dataclass(frozen=True)
class WindForecast:
    """One model run over one area. Arrays are time, row, column in m/s, with NaN for missing."""

    model: ModelName
    source: str
    run_time_unix_s: int
    model_last_time_unix_s: int
    valid_times_unix_s: list[int]
    wind_axes: WindAxes
    grid: Grid | ReducedGaussianGrid
    crop: Crop | RowCrops
    wind_u_m_per_s: FloatArray
    wind_v_m_per_s: FloatArray
    gust_m_per_s: FloatArray
    """Left out of the file if every value is missing."""


@dataclass(frozen=True)
class CurrentForecast:
    """The current near the surface. Arrays are time, row, column in m/s, with NaN on land."""

    model: str
    source: str
    run_time_unix_s: int
    model_last_time_unix_s: int
    valid_times_unix_s: list[int]
    grid: Grid
    crop: Crop
    east_m_per_s: FloatArray
    north_m_per_s: FloatArray


@dataclass(frozen=True)
class WaveForecast:
    """Arrays are time, row, column, with NaN on land. East and north are the height times the
    direction in which the waves travel."""

    model: str
    source: str
    run_time_unix_s: int
    model_last_time_unix_s: int
    valid_times_unix_s: list[int]
    grid: Grid
    crop: Crop
    height_m: FloatArray
    period_s: FloatArray
    east_m: FloatArray
    north_m: FloatArray


Forecast = WindForecast | CurrentForecast | WaveForecast


def encode_wind_file(forecast: WindForecast) -> bytes:
    """Return the bytes of the wind file. The same forecast always gives the same bytes."""
    _check_missing_points(forecast)
    variables = {
        "wind_u": forecast.wind_u_m_per_s,
        "wind_v": forecast.wind_v_m_per_s,
    }
    if not np.isnan(forecast.gust_m_per_s).all():
        variables["gust"] = forecast.gust_m_per_s
    return _encode(forecast, forecast.wind_axes, variables)


def encode_current_file(forecast: CurrentForecast) -> bytes:
    """Return the bytes of a current file, which has the same form as a wind file."""
    variables = {"current_u": forecast.east_m_per_s, "current_v": forecast.north_m_per_s}
    return _encode(forecast, "true_north", variables)


def encode_wave_file(forecast: WaveForecast) -> bytes:
    """Return the bytes of a wave file, which has the same form as a wind file."""
    variables = {
        "wave_height": forecast.height_m,
        "wave_period": forecast.period_s,
        "wave_east": forecast.east_m,
        "wave_north": forecast.north_m,
    }
    return _encode(forecast, "true_north", variables)


def _encode(forecast: Forecast, axes: WindAxes, variables: dict[str, FloatArray]) -> bytes:
    _check_times(forecast.valid_times_unix_s)
    _check_crop(forecast.grid, forecast.crop)
    shape = (len(forecast.valid_times_unix_s), *forecast.crop.shape)
    values = b"".join(_encode_values(name, array, shape) for name, array in variables.items())
    header = json.dumps(_header(forecast, axes, list(variables)), allow_nan=False).encode()
    content = struct.pack("<I", len(header)) + header + values
    # gzip normally stores the current time, which would make every file different.
    return MAGIC + bytes([FORMAT_VERSION]) + gzip.compress(content, mtime=0)


def unpack(content: bytes) -> tuple[dict[str, Any], bytes]:
    """Return the header and the stored integers of a file made here."""
    start = MAGIC + bytes([FORMAT_VERSION])
    if not content.startswith(start):
        raise ValueError(f"This is not a wind file of version {FORMAT_VERSION}.")
    try:
        unpacked = gzip.decompress(content[len(start) :])
        (length,) = struct.unpack_from("<I", unpacked)
        header: dict[str, Any] = json.loads(unpacked[4 : 4 + length])
    except (EOFError, OSError, zlib.error, struct.error) as error:
        raise ValueError(f"This wind file is damaged: {error}") from error
    return header, unpacked[4 + length :]


def _header(forecast: Forecast, axes: WindAxes, variable_names: list[str]) -> dict[str, object]:
    crop = asdict(forecast.crop)
    return {
        "model": forecast.model,
        "source": forecast.source,
        "run_time_unix_s": forecast.run_time_unix_s,
        "model_last_time_unix_s": forecast.model_last_time_unix_s,
        "valid_times_unix_s": forecast.valid_times_unix_s,
        "wind_axes": axes,
        "grid": asdict(forecast.grid)
        | (crop if isinstance(forecast.crop, RowCrops) else {"crop": crop}),
        "variables": [
            {"name": name, "units": UNITS[name], "scale": SCALE, "offset": 0}
            for name in variable_names
        ],
    }


def _check_times(valid_times_unix_s: list[int]) -> None:
    if not valid_times_unix_s:
        raise ValueError("The forecast has no times.")
    for earlier, later in pairwise(valid_times_unix_s):
        if later <= earlier:
            raise ValueError(f"Forecast times must rise, but {later} comes after {earlier}.")


def _check_crop(grid: Grid | ReducedGaussianGrid, crop: Crop | RowCrops) -> None:
    if isinstance(grid, ReducedGaussianGrid) or isinstance(crop, RowCrops):
        if not (isinstance(grid, ReducedGaussianGrid) and isinstance(crop, RowCrops)):
            raise ValueError("A reduced grid needs a crop for each row, and no other grid has one.")
        return
    wraps = isinstance(grid, LatLonGrid) and grid.wraps
    last_column = crop.first_column if wraps else crop.first_column + crop.columns - 1
    fits = (
        crop.rows >= SMALLEST_CROP_SIDE
        and SMALLEST_CROP_SIDE <= crop.columns <= grid.model_columns
        and crop.first_row >= 0
        and crop.first_column >= 0
        and crop.first_row + crop.rows <= grid.model_rows
        and last_column < grid.model_columns
    )
    if not fits:
        raise ValueError(
            f"{crop} does not fit on a grid of {grid.model_rows} rows "
            f"and {grid.model_columns} columns, or is smaller than 2 by 2."
        )


def _check_missing_points(forecast: WindForecast) -> None:
    missing = np.isnan(np.concatenate([forecast.wind_u_m_per_s, forecast.wind_v_m_per_s]))
    if (missing != missing[0]).any():
        raise ValueError(f"{forecast.model} wind is missing for part of the time.")


def _encode_values(name: str, values: FloatArray, shape: tuple[int, int, int]) -> bytes:
    if values.shape != shape:
        raise ValueError(f"{name} has shape {values.shape}, but the times and crop need {shape}.")
    integers = np.rint(values / SCALE)
    missing = np.isnan(integers)
    too_large = ~missing & (np.abs(integers) > LARGEST_INTEGER)
    if too_large.any():
        raise ValueError(
            f"{name} has a value of {values[too_large][0]} {UNITS[name]}. "
            f"The file can hold up to {LARGEST_INTEGER * SCALE} {UNITS[name]}."
        )
    return np.where(missing, MISSING_INTEGER, integers).astype("<i2").tobytes()
