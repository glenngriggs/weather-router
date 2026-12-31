"""Turns the land of each cell into coastlines."""

import math
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass

import numpy as np
import numpy.typing as npt
import shapely
from shapely import MultiLineString
from shapely.geometry.base import BaseGeometry

from weather_router_map.cells import WORLD, Box, Cell, Side, join, pieces_on_sides, rings_of
from weather_router_map.land_file import Line
from weather_router_map.runs import runs_of_true

METERS_PER_UNIT = 1.11195  # Of latitude, on a sphere of 6371 km.
TOLERANCE_M = 5.0
# Far from the detailed areas the coast is drawn roughly, but always on the side of the water.
FAR_TOLERANCE_M = 50.0
# So that rounding never eats into the land.
SPARE_M = 2.0
CORNERS_PER_QUARTER = 2


@dataclass(frozen=True)
class CellShore:
    corner_is_land: bool
    lines: list[Line]
    # Where land starts or stops along each side of the cell.
    land_ends_on_sides: dict[Side, npt.NDArray[np.int64]]

    @property
    def has_land(self) -> bool:
        return bool(self.lines) or any(len(ends) for ends in self.land_ends_on_sides.values())


def shore_of_cell(cell: Cell, land: BaseGeometry, tolerance_m: float = TOLERANCE_M) -> CellShore:
    """Follow the outline of the land in one cell, leaving out the sides of the cell itself."""
    lines: list[Line] = []
    ends: dict[Side, list[Line]] = defaultdict(list)
    for ring in rings_of(land):
        is_on_any_side = np.zeros(len(ring) - 1, dtype=np.bool_)
        for side, is_on_side, along in pieces_on_sides(cell, ring):
            is_on_any_side |= is_on_side
            ends[side].append(along.ravel())
        lines += _open_lines(ring, ~is_on_any_side)
    return CellShore(
        corner_is_land=_starts_with_land(cell, land),
        lines=simplify(lines, cell.south_deg + 0.5, tolerance_m),
        land_ends_on_sides={side: _seen_odd_times(parts) for side, parts in ends.items()},
    )


def far_shore_of_cell(cell: Cell, land: Iterable[BaseGeometry]) -> CellShore:
    """Draw a rough coast that has all the land behind it, down to the smallest rock.

    Simplifying moves a coast by up to the tolerance. It is done twice, first to save time, so
    the land is widened by twice as much in between. Ways of less than about 200 meters close.
    """
    lat_deg = cell.south_deg + 0.5
    rough = shapely.simplify(_squeeze(join(land), lat_deg), FAR_TOLERANCE_M / METERS_PER_UNIT)
    wide = widen(_stretch(rough, lat_deg), 2 * FAR_TOLERANCE_M + SPARE_M, lat_deg)
    covered = shapely.intersection(wide, cell.square, grid_size=1)
    return shore_of_cell(cell, covered, FAR_TOLERANCE_M)


def widen(shape: BaseGeometry, reach_m: float, lat_deg: float) -> BaseGeometry:
    """Add at least this much on all sides."""
    # The corners of the round parts lie on a circle, and the flat sides between them inside it.
    reach_units = reach_m / METERS_PER_UNIT / math.cos(math.pi / 4 / CORNERS_PER_QUARTER)
    wide = shapely.buffer(_squeeze(shape, lat_deg), reach_units, quad_segs=CORNERS_PER_QUARTER)
    return _stretch(wide, lat_deg)


def shore_on_sides(shores: Iterable[CellShore]) -> list[Line]:
    """Return the coast that runs exactly along a side, with land on one side of it only.

    This also closes the gap where a detailed cell meets a simplified one. There the two
    coastlines cross the side at slightly different places.
    """
    ends: dict[Side, list[Line]] = defaultdict(list)
    for shore in shores:
        for side, positions in shore.land_ends_on_sides.items():
            # The south pole is on land, and nothing lies beyond it.
            if side.is_west or side.cell.south_deg > WORLD.south_deg:
                ends[side].append(positions)
    # An end that both cells have cancels out. What is left comes in pairs.
    return [
        side.line(start, end)
        for side, both in ends.items()
        for start, end in _seen_odd_times(both).reshape(-1, 2).tolist()
    ]


def simplify(lines: list[Line], lat_deg: float, tolerance_m: float) -> list[Line]:
    """Drop points that move the shore by less than the tolerance.

    The lines are done together, so that no line is pulled across another one. Line ends stay.
    """
    if not lines:
        return []
    squeezed = _squeeze(MultiLineString(lines), lat_deg)
    simple = shapely.simplify(squeezed, tolerance_m / METERS_PER_UNIT, preserve_topology=True)
    return [
        np.rint(shapely.get_coordinates(part)).astype(np.int64)
        for part in shapely.get_parts(_stretch(simple, lat_deg))
    ]


def _squeeze(shape: BaseGeometry, lat_deg: float) -> BaseGeometry:
    """A degree of longitude is shorter than one of latitude. This makes both equally long."""
    return shapely.transform(shape, lambda points: points * _lon_scale(lat_deg))


def _stretch(shape: BaseGeometry, lat_deg: float) -> BaseGeometry:
    return shapely.transform(shape, lambda points: points / _lon_scale(lat_deg))


def _lon_scale(lat_deg: float) -> npt.NDArray[np.float64]:
    return np.array([math.cos(math.radians(lat_deg)), 1.0])


def _starts_with_land(cell: Cell, land: BaseGeometry) -> bool:
    """Whether there is land right at the south west corner, on the inside of the cell."""
    west, south, _, _ = Box.of_cell(cell).units
    return bool(shapely.intersects_xy(land, west + 0.5, south + 0.5))


def _open_lines(ring: Line, is_shore: npt.NDArray[np.bool_]) -> list[Line]:
    """Split a ring where it runs along the side of the cell."""
    if is_shore.all():
        return [ring]
    if not is_shore.any():
        return []
    # Start the ring on a side, so that no line is split where the ring happens to start.
    shift = int(np.flatnonzero(~is_shore)[0])
    points = np.roll(ring[:-1], -shift, axis=0)
    return [
        points.take(range(start, end + 1), axis=0, mode="wrap")
        for start, end in runs_of_true(np.roll(is_shore, -shift))
    ]


def _seen_odd_times(positions: list[Line]) -> Line:
    values, counts = np.unique(np.concatenate(positions), return_counts=True)
    return values[counts % 2 == 1]
