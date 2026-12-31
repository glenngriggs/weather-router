"""The area of a passage, and which part of a model grid covers it."""

import math
from dataclasses import dataclass

import numpy as np

from weather_router_wind.wind_file import (
    Crop,
    FloatArray,
    Grid,
    LambertGrid,
    LatLonGrid,
    ReducedGaussianGrid,
    RowCrop,
    RowCrops,
)

# Enough cells for the engine to interpolate at the edge of the box.
MARGIN_CELLS = 3
FULL_CIRCLE_DEG = 360.0


@dataclass(frozen=True)
class Box:
    """If west is greater than east, the box crosses the date line."""

    south_deg: float
    west_deg: float
    north_deg: float
    east_deg: float

    def __post_init__(self) -> None:
        if not -90 <= self.south_deg <= self.north_deg <= 90:
            raise ValueError(
                f"The box runs from {self.south_deg} to {self.north_deg} degrees north. "
                "South must come first, and both must be between -90 and 90."
            )
        for lon_deg in (self.west_deg, self.east_deg):
            if not -FULL_CIRCLE_DEG <= lon_deg <= FULL_CIRCLE_DEG:
                raise ValueError(f"Longitude {lon_deg} is not between -360 and 360 degrees.")

    @property
    def width_deg(self) -> float:
        width_deg = self.east_deg - self.west_deg
        return FULL_CIRCLE_DEG if width_deg >= FULL_CIRCLE_DEG else width_deg % FULL_CIRCLE_DEG


def crop_to_box(grid: Grid, lat_deg: FloatArray, lon_deg: FloatArray, box: Box) -> Crop:
    """Return the rows and columns that hold the box plus a margin.

    The coordinates are the ones ecCodes gives for each row and column of the whole grid.
    """
    lat_margin_deg = MARGIN_CELLS * _cell_size_deg(grid)
    # Meridians get closer towards the poles, so one cell spans more degrees of longitude there.
    highest_lat_deg = max(abs(box.south_deg), abs(box.north_deg))
    lon_margin_deg = lat_margin_deg / math.cos(math.radians(highest_lat_deg))

    degrees_east_of_box_edge = (lon_deg - (box.west_deg - lon_margin_deg)) % FULL_CIRCLE_DEG
    inside = (
        (lat_deg >= box.south_deg - lat_margin_deg)
        & (lat_deg <= box.north_deg + lat_margin_deg)
        & (degrees_east_of_box_edge <= box.width_deg + 2 * lon_margin_deg)
    )
    if not inside.any():
        raise ValueError(f"{box} is outside the model area.")
    wraps = isinstance(grid, LatLonGrid) and grid.wraps
    first_row, rows = _span(inside.any(axis=1), wraps=False)
    first_column, columns = _span(inside.any(axis=0), wraps=wraps)
    return Crop(first_row, first_column, rows, columns)


def crop_rows_to_box(grid: ReducedGaussianGrid, box: Box) -> RowCrops:
    """The same for a reduced grid, which has another number of points in every row."""
    # The engine spaces the rows evenly in the same way. docs/WIND_FILE.md has the numbers.
    row_step_deg = 180 / (2 * grid.n + 0.5)
    northern, southern = (
        grid.n - 0.5 - lat_deg / row_step_deg for lat_deg in (box.north_deg, box.south_deg)
    )
    first_row = max(math.floor(northern) - MARGIN_CELLS, 0)
    last_row = min(math.ceil(southern) + MARGIN_CELLS, 2 * grid.n - 1)
    crops = []
    for row in range(first_row, last_row + 1):
        points = points_in_row(grid, row)
        west = (box.west_deg % FULL_CIRCLE_DEG) * points / FULL_CIRCLE_DEG
        first = math.floor(west) - MARGIN_CELLS
        last = math.ceil(west + box.width_deg * points / FULL_CIRCLE_DEG) + MARGIN_CELLS
        crops.append(RowCrop(first % points, min(last - first + 1, points)))
    return RowCrops(first_row, tuple(crops))


def points_in_row(grid: ReducedGaussianGrid, row: int) -> int:
    rows_from_pole = min(row, 2 * grid.n - 1 - row)
    return 20 + 4 * rows_from_pole


def cut(values: FloatArray, crop: Crop) -> FloatArray:
    """Return the cropped part of a whole grid. Columns may run past the last one."""
    columns = np.arange(crop.first_column, crop.first_column + crop.columns) % values.shape[1]
    return values[crop.first_row : crop.first_row + crop.rows, columns]


def _cell_size_deg(grid: Grid) -> float:
    if isinstance(grid, LambertGrid):
        return math.degrees(grid.step_m / grid.earth_radius_m)
    return abs(grid.lat_step_deg)


def _span(used: np.ndarray[tuple[int], np.dtype[np.bool_]], wraps: bool) -> tuple[int, int]:
    """Return the first used index and how many follow, going past the end if the grid wraps."""
    if wraps and used[0] and used[-1] and not used.all():
        return int(np.flatnonzero(~used)[-1]) + 1, int(used.sum())
    indexes = np.flatnonzero(used)
    return int(indexes[0]), int(indexes[-1] - indexes[0]) + 1
