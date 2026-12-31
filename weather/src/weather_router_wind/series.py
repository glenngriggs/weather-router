"""Past wind from the long series that Open-Meteo keeps in its bucket.

A series has the first hours of every model run, one run after the other. For HRRR that is hour 0
of the run of every hour. For ECMWF it is hours 0 to 5 of the four runs of a day. We checked both
on October 1, 2026 against the runs themselves.
"""

import time
from collections import deque
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import datetime
from functools import cache

import numpy as np
from omfiles import OmFileReader

from weather_router_wind.box import Box, crop_rows_to_box, crop_to_box, points_in_row
from weather_router_wind.download import ByteRange, PartsReader, file_size
from weather_router_wind.measured import node_places
from weather_router_wind.wind_file import (
    Crop,
    FloatArray,
    LambertGrid,
    LatLonGrid,
    ModelName,
    ReducedGaussianGrid,
    RowCrops,
    WindAxes,
    WindForecast,
)

ARCHIVE = "https://openmeteo.s3.amazonaws.com/data"
HOUR_S = 3600
PAUSE_S = 0.05
# The library asks for one small piece after the other. This much holds two rows of HRRR.
READ_AHEAD_BYTES = 250_000
# The library goes back to the index of the file for each row, so some pieces are kept.
PIECES_KEPT = 16


@dataclass(frozen=True)
class Series:
    model: ModelName
    folder: str
    step_hours: int
    steps_per_file: int
    wind_axes: WindAxes
    grid: LambertGrid | LatLonGrid | ReducedGaussianGrid


# From ecCodes on NOAA's own files, as in docs/WIND_FILE.md.
HRRR_GRID = LambertGrid(
    earth_radius_m=6371229,
    tangent_lat_deg=38.5,
    central_lon_deg=-97.5,
    first_lat_deg=21.138123,
    first_lon_deg=-122.719528,
    step_m=3000,
    model_rows=1059,
    model_columns=1799,
)
HRRR_SERIES = Series(
    model="HRRR",
    folder="ncep_hrrr_conus",
    step_hours=1,
    steps_per_file=145,
    wind_axes="grid",
    grid=HRRR_GRID,
)
ECMWF_SERIES = Series(
    model="ECMWF",
    folder="ecmwf_ifs",
    step_hours=1,
    steps_per_file=504,
    wind_axes="true_north",
    grid=ReducedGaussianGrid(n=1280),
)
ECMWF_0_25_DEG_SERIES = Series(
    model="ECMWF",
    folder="ecmwf_ifs025",
    step_hours=3,
    steps_per_file=104,
    wind_axes="true_north",
    grid=LatLonGrid(
        first_lat_deg=-90,
        lat_step_deg=0.25,
        first_lon_deg=-180,
        lon_step_deg=0.25,
        model_rows=721,
        model_columns=1440,
        wraps=True,
    ),
)


class _RemoteFile:
    """What the reader needs of a file system. It sends one request at a time, with a pause."""

    def __init__(self, url: str) -> None:
        self._reader = PartsReader(url)
        self._pieces: deque[tuple[int, bytes]] = deque(maxlen=PIECES_KEPT)

    def size(self, path: str) -> int:
        return file_size(path)

    def cat_file(self, path: str, start: int, end: int) -> bytes:
        for piece_start, piece in self._pieces:
            if piece_start <= start and end <= piece_start + len(piece):
                return piece[start - piece_start : end - piece_start]
        time.sleep(PAUSE_S)
        last = max(end, start + READ_AHEAD_BYTES) - 1
        content = self._reader.read(ByteRange(start, last))
        self._pieces.append((start, content))
        return content[: end - start]


def fetch_series(
    series: Series, first_time: datetime, last_time: datetime, box: Box
) -> WindForecast:
    """Return the wind from the last step at or before the first time to the one after the last."""
    step_s = series.step_hours * HOUR_S
    steps = range(
        int(first_time.timestamp()) // step_s, -(-int(last_time.timestamp()) // step_s) + 1
    )
    if len(steps) < 1:
        raise ValueError(f"The last time, {last_time}, is before the first one, {first_time}.")
    if isinstance(series.grid, ReducedGaussianGrid):
        crop: Crop | RowCrops = crop_rows_to_box(series.grid, box)
    else:
        crop = crop_to_box(series.grid, *grid_coordinates(series.grid), box)
    pieces = list(_pieces(series.grid, crop))

    def read(variable: str) -> FloatArray:
        arrays = [
            _read_file(f"{ARCHIVE}/{series.folder}/{variable}/chunk_{number}.om", hours, pieces)
            for number, hours in _split_by_file(steps, series.steps_per_file)
        ]
        return np.concatenate(arrays).reshape(len(steps), *crop.shape)

    wind_u, wind_v = read("wind_u_component_10m"), read("wind_v_component_10m")
    times = [step * step_s for step in steps]
    return WindForecast(
        model=series.model,
        source=f"{ARCHIVE}/{series.folder}/",
        run_time_unix_s=times[0],
        model_last_time_unix_s=times[-1],
        valid_times_unix_s=times,
        wind_axes=series.wind_axes,
        grid=series.grid,
        crop=crop,
        wind_u_m_per_s=wind_u,
        wind_v_m_per_s=wind_v,
        # No past gusts are needed, because the boats in the backtest have no limits.
        gust_m_per_s=np.full_like(wind_u, np.nan),
    )


@cache
def grid_coordinates(grid: LambertGrid | LatLonGrid) -> tuple[FloatArray, FloatArray]:
    places = node_places(grid, Crop(0, 0, grid.model_rows, grid.model_columns))
    shape = grid.model_rows, grid.model_columns
    return places.lat_deg.reshape(shape), places.lon_deg.reshape(shape)


def _split_by_file(steps: range, steps_per_file: int) -> Iterator[tuple[int, slice]]:
    """Return the number of each file and the steps to take from it."""
    for number in range(steps[0] // steps_per_file, steps[-1] // steps_per_file + 1):
        start = number * steps_per_file
        yield (
            number,
            slice(max(steps[0] - start, 0), min(steps[-1] - start + 1, steps_per_file)),
        )


def _pieces(
    grid: LambertGrid | LatLonGrid | ReducedGaussianGrid, crop: Crop | RowCrops
) -> Iterator[slice]:
    """Return the cropped points of each row, counted from the first point of the whole grid."""
    if isinstance(grid, ReducedGaussianGrid):
        row_points = [points_in_row(grid, row) for row in range(2 * grid.n)]
    else:
        row_points = [grid.model_columns] * grid.model_rows
    row_starts = np.cumsum([0, *row_points])
    if isinstance(crop, RowCrops):
        crops = [(part.first_point, part.points) for part in crop.row_crops]
    else:
        crops = [(crop.first_column, crop.columns)] * crop.rows
    for row, (first, points) in enumerate(crops, start=crop.first_row):
        start, length = int(row_starts[row]), row_points[row]
        # A crop can run past the end of its row and go on at the start of it.
        before_end = min(points, length - first)
        yield slice(start + first, start + first + before_end)
        if before_end < points:
            yield slice(start, start + points - before_end)


def _read_file(url: str, steps: slice, pieces: list[slice]) -> FloatArray:
    """Return time, point. Some files hold the grid row by row and others as one long row."""
    reader = OmFileReader.from_fsspec(_RemoteFile(url), url)
    points = []
    for piece in pieces:
        if len(reader.shape) == 2:
            points.append(reader[piece, steps])
        else:
            row, first = divmod(piece.start, reader.shape[1])
            points.append(reader[row, slice(first, first + piece.stop - piece.start), steps])
    return np.concatenate(points).astype(np.float64).T
