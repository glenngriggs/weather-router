"""Spreads the difference between measured and model wind over a model grid.

Only for races that were sailed. A forecast has no measured wind to compare with.
"""

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from weather_router_wind.wind_file import Crop, LambertGrid, LatLonGrid

FloatArray = NDArray[np.float64]

EARTH_RADIUS_NM = 3440.065


@dataclass(frozen=True)
class Spread:
    """How far a station counts, and how much."""

    distance_nm: float
    """At this distance a station has 61 percent of its weight, and 14 percent at twice that."""
    trust: float
    """The share of its difference that a lone station gets right where it stands."""

    def __post_init__(self) -> None:
        # With full trust even a station at the other end of the grid would count.
        if not (0 < self.trust < 1 and self.distance_nm > 0):
            raise ValueError(f"{self} needs a distance above 0 and a trust between 0 and 1.")


@dataclass(frozen=True)
class Places:
    lat_deg: FloatArray
    lon_deg: FloatArray


def spread_differences(
    differences: FloatArray, distances_nm: FloatArray, spread: Spread
) -> FloatArray:
    """Return the correction at each place and time.

    The differences are station, time, with NaN where a station has no reading. The distances
    are place, station.
    """
    weights = np.exp(-0.5 * (distances_nm / spread.distance_nm) ** 2)
    is_known = ~np.isnan(differences)
    total = weights @ np.where(is_known, differences, 0.0)
    # The model counts as one more station that sees no difference, so far from every real
    # station it wins.
    weight_of_model = 1 / spread.trust - 1
    correction: FloatArray = total / (weights @ is_known.astype(float) + weight_of_model)
    return correction


def distances_nm(from_places: Places, to_places: Places) -> FloatArray:
    """Return the distance from each of the first places to each of the second ones."""
    lat = np.radians(from_places.lat_deg)[:, np.newaxis]
    other_lat = np.radians(to_places.lat_deg)[np.newaxis, :]
    lon = np.radians(from_places.lon_deg)[:, np.newaxis]
    half_lon = (np.radians(to_places.lon_deg)[np.newaxis, :] - lon) / 2
    chord = (
        np.sin((other_lat - lat) / 2) ** 2 + np.cos(lat) * np.cos(other_lat) * np.sin(half_lon) ** 2
    )
    distances: FloatArray = 2 * EARTH_RADIUS_NM * np.arcsin(np.sqrt(np.minimum(chord, 1)))
    return distances


def node_places(grid: LatLonGrid | LambertGrid, crop: Crop) -> Places:
    """Return the place of every node in the file, row after row."""
    rows, columns = np.meshgrid(
        np.arange(crop.first_row, crop.first_row + crop.rows, dtype=float),
        np.arange(crop.first_column, crop.first_column + crop.columns, dtype=float),
        indexing="ij",
    )
    if isinstance(grid, LatLonGrid):
        return Places(
            (grid.first_lat_deg + rows * grid.lat_step_deg).ravel(),
            (grid.first_lon_deg + columns * grid.lon_step_deg).ravel(),
        )
    cone, scale = _cone(grid)
    first_x_m, first_y_m = _lambert_plane(
        grid, np.array(grid.first_lat_deg), np.array(grid.first_lon_deg)
    )
    x_m = (first_x_m + columns * grid.step_m).ravel()
    y_m = (first_y_m + rows * grid.step_m).ravel()
    lat_deg = 2 * np.degrees(np.arctan((scale / np.hypot(x_m, y_m)) ** (1 / cone))) - 90
    lon_deg = grid.central_lon_deg + np.degrees(np.arctan2(x_m, -y_m)) / cone
    return Places(lat_deg, (lon_deg + 180) % 360 - 180)


def cells(
    grid: LatLonGrid | LambertGrid, crop: Crop, places: Places
) -> tuple[FloatArray, FloatArray]:
    """Return the row and column of each place, counted from the first node in the file."""
    if isinstance(grid, LatLonGrid):
        rows = (places.lat_deg - grid.first_lat_deg) / grid.lat_step_deg
        columns = (places.lon_deg - grid.first_lon_deg) / grid.lon_step_deg
    else:
        first_x_m, first_y_m = _lambert_plane(
            grid, np.array(grid.first_lat_deg), np.array(grid.first_lon_deg)
        )
        x_m, y_m = _lambert_plane(grid, places.lat_deg, places.lon_deg)
        rows, columns = (y_m - first_y_m) / grid.step_m, (x_m - first_x_m) / grid.step_m
    return rows - crop.first_row, columns - crop.first_column


def up_directions_deg(grid: LatLonGrid | LambertGrid, lon_deg: FloatArray) -> FloatArray:
    """Return the true direction in which the columns of the grid point."""
    if isinstance(grid, LatLonGrid):
        return np.zeros_like(lon_deg)
    cone, _ = _cone(grid)
    return cone * _degrees_from_center(grid, lon_deg)


def _lambert_plane(
    grid: LambertGrid, lat_deg: FloatArray, lon_deg: FloatArray
) -> tuple[FloatArray, FloatArray]:
    """Return meters right of the central longitude and up, both from the pole."""
    cone, scale = _cone(grid)
    from_pole_m = scale / np.tan(np.radians(45 + lat_deg / 2)) ** cone
    angle = np.radians(cone * _degrees_from_center(grid, lon_deg))
    return from_pole_m * np.sin(angle), -from_pole_m * np.cos(angle)


def _degrees_from_center(grid: LambertGrid, lon_deg: FloatArray) -> FloatArray:
    degrees: FloatArray = (lon_deg - grid.central_lon_deg + 180) % 360 - 180
    return degrees


def _cone(grid: LambertGrid) -> tuple[float, float]:
    tangent = np.radians(grid.tangent_lat_deg)
    cone = float(np.sin(tangent))
    half = float(np.tan(np.pi / 4 + tangent / 2))
    return cone, grid.earth_radius_m * float(np.cos(tangent)) * half**cone / cone
