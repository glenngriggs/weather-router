"""Cuts the world into square degrees, so that no shape gets too big to work on.

All shapes here use whole land file units. One unit is about 1 meter.
"""

import math
from collections import defaultdict
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass

import numpy as np
import numpy.typing as npt
import shapely
from shapely import Polygon
from shapely.geometry.base import BaseGeometry

from weather_router_map.land_file import UNITS_PER_DEG, Line


@dataclass(frozen=True, order=True)
class Cell:
    """One square degree, named after its south west corner."""

    south_deg: int
    west_deg: int

    @property
    def square(self) -> BaseGeometry:
        return shapely.box(*Box.of_cell(self).units)

    def next_to(self, degrees_north: int, degrees_east: int) -> "Cell":
        """East of 180 degrees the cells start again at -180."""
        west_deg = (self.west_deg + degrees_east + 180) % 360 - 180
        return Cell(self.south_deg + degrees_north, west_deg)


@dataclass(frozen=True)
class Box:
    """An area with whole degrees for sides."""

    west_deg: int
    south_deg: int
    east_deg: int
    north_deg: int

    @staticmethod
    def of_cell(cell: Cell) -> "Box":
        return Box(cell.west_deg, cell.south_deg, cell.west_deg + 1, cell.south_deg + 1)

    @property
    def degrees(self) -> tuple[int, int, int, int]:
        return self.west_deg, self.south_deg, self.east_deg, self.north_deg

    @property
    def units(self) -> tuple[int, int, int, int]:
        west, south, east, north = (deg * UNITS_PER_DEG for deg in self.degrees)
        return west, south, east, north

    def cells(self) -> Iterator[Cell]:
        for south_deg in range(self.south_deg, self.north_deg):
            for west_deg in range(self.west_deg, self.east_deg):
                yield Cell(south_deg, west_deg)

    def halves(self) -> tuple["Box", "Box"]:
        west, south, east, north = self.degrees
        if east - west >= north - south:
            middle = (west + east) // 2
            return Box(west, south, middle, north), Box(middle, south, east, north)
        middle = (south + north) // 2
        return Box(west, south, east, middle), Box(west, middle, east, north)


WORLD = Box(-180, -90, 180, 90)


@dataclass(frozen=True, order=True)
class Side:
    """The line between two cells: the west or the south side of one of them."""

    cell: Cell
    is_west: bool

    def line(self, start: int, end: int) -> Line:
        """The part of the side between two positions along it."""
        west, south, _, _ = Box.of_cell(self.cell).units
        if self.is_west:
            return np.array([[west, start], [west, end]])
        return np.array([[start, south], [end, south]])


def cells_around(shape: BaseGeometry) -> set[Cell]:
    """The cells that the bounding box of a shape reaches into, not those it only touches."""
    west, south, east, north = (units / UNITS_PER_DEG for units in shape.bounds)
    box = Box(math.floor(west), math.floor(south), math.ceil(east), math.ceil(north))
    return set(box.cells())


def cut_into_cells(
    shapes: Iterable[BaseGeometry], area: Box = WORLD
) -> dict[Cell, list[BaseGeometry]]:
    """Cut polygons along every whole degree."""
    cells: dict[Cell, list[BaseGeometry]] = defaultdict(list)
    # Halving again and again is much faster than cutting each cell from a whole continent.
    waiting = [(part, area) for shape in shapes for part in _cut(shape, area)]
    while waiting:
        shape, box = waiting.pop()
        if box.east_deg - box.west_deg == 1 and box.north_deg - box.south_deg == 1:
            cells[Cell(box.south_deg, box.west_deg)].append(shape)
        else:
            waiting += [(part, half) for half in box.halves() for part in _cut(shape, half)]
    return dict(cells)


def _cut(shape: BaseGeometry, box: Box) -> Sequence[BaseGeometry]:
    """The polygons of a shape that are inside the box."""
    west, south, east, north = box.units
    shape_west, shape_south, shape_east, shape_north = shape.bounds
    if shape_west >= east or shape_east <= west or shape_south >= north or shape_north <= south:
        return []
    if (
        shape_west >= west
        and shape_east <= east
        and shape_south >= south
        and shape_north <= north
        and shape.geom_type == "Polygon"
    ):
        return [shape]
    return polygons_in(shapely.intersection(shape, shapely.box(*box.units)))


def polygons_in(shape: BaseGeometry) -> list[Polygon]:
    """Cutting and repairing can leave loose lines and points, which have no land in them."""
    valid = shape if shape.is_valid else shapely.make_valid(shape)
    parts = shapely.get_parts(shapely.get_parts(valid))
    return [part for part in parts if isinstance(part, Polygon)]


def join(shapes: Iterable[BaseGeometry]) -> BaseGeometry:
    """Put every point on a whole unit, so that cells next to each other fit exactly."""
    polygons = [polygon for shape in shapes for polygon in polygons_in(shape)]
    return shapely.union_all(polygons, grid_size=1)


def only_areas(shape: BaseGeometry) -> BaseGeometry:
    """Drop the lines and points where two shapes only touch."""
    return shapely.MultiPolygon(polygons_in(shape))


def rings_of(shape: BaseGeometry) -> list[Line]:
    rings = shapely.get_rings(polygons_in(shape))
    return [np.rint(shapely.get_coordinates(ring)).astype(np.int64) for ring in rings]


def pieces_on_sides(cell: Cell, ring: Line) -> list[tuple[Side, npt.NDArray[np.bool_], Line]]:
    """For each side, which pieces of the ring run along it, and where they start and end."""
    west, south, east, north = Box.of_cell(cell).units
    sides = (
        (Side(cell, is_west=True), 0, west),
        (Side(cell, is_west=False), 1, south),
        (Side(cell.next_to(0, 1), is_west=True), 0, east),
        (Side(cell.next_to(1, 0), is_west=False), 1, north),
    )
    found = []
    for side, axis, position in sides:
        is_on_side = (ring[:-1, axis] == position) & (ring[1:, axis] == position)
        along = np.column_stack((ring[:-1, 1 - axis], ring[1:, 1 - axis]))[is_on_side]
        found.append((side, is_on_side, along))
    return found
