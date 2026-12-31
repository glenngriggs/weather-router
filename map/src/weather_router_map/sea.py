"""Finds all water that is connected to the sea or the Great Lakes, across every cell."""

from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field

import shapely
from shapely import Polygon
from shapely.geometry.base import BaseGeometry

from weather_router_map.cells import (
    Cell,
    Side,
    join,
    only_areas,
    pieces_on_sides,
    polygons_in,
    rings_of,
)

# A dam is drawn as a line. This much on both sides of it is taken as land.
DAM_HALF_WIDTH_UNITS = 5.0
# For shapely: two shapes share an area, not just an edge.
INSIDES_MEET = "T********"


@dataclass(frozen=True)
class CellSources:
    """The shapes that touch one cell."""

    land: list[BaseGeometry]
    inland_water: list[BaseGeometry] = field(default_factory=list)
    great_lakes: list[BaseGeometry] = field(default_factory=list)
    barriers: list[BaseGeometry] = field(default_factory=list)


@dataclass(frozen=True)
class WaterLinks:
    """What one connected piece of water within a cell touches."""

    is_sea: bool
    # Start and end of the water along each side of the cell.
    openings: list[tuple[Side, int, int]]


def water_in_cell(cell: Cell, sources: CellSources) -> tuple[list[Polygon], list[WaterLinks]]:
    """Join the sea with the rivers, lakes and lagoons, cut at the dams.

    The shape of each piece of water comes first, then what each piece touches.
    """
    open_water = shapely.difference(cell.square, join(sources.land), grid_size=1)
    sea = join([open_water, *sources.great_lakes])
    linked_water = _linked_water(cell, sea, sources.inland_water)
    dams = [shapely.buffer(dam, DAM_HALF_WIDTH_UNITS) for dam in sources.barriers]
    inland_water = shapely.difference(join(linked_water), join(dams), grid_size=1)
    all_water = polygons_in(join([sea, inland_water]))
    shapely.prepare(sea)
    return all_water, [
        WaterLinks(is_sea=_overlaps(sea, shape), openings=_openings(cell, shape))
        for shape in all_water
    ]


def connected_to_sea(cells: Mapping[Cell, list[WaterLinks]]) -> dict[Cell, set[int]]:
    """Start at the sea, follow the water from cell to cell, and number the pieces reached."""
    openings: dict[Side, list[tuple[int, int, Cell, int]]] = defaultdict(list)
    for cell, parts in cells.items():
        for number, part in enumerate(parts):
            for side, start, end in part.openings:
                openings[side].append((start, end, cell, number))
    waiting = [
        (cell, number)
        for cell, parts in cells.items()
        for number, part in enumerate(parts)
        if part.is_sea
    ]
    reached = set(waiting)
    while waiting:
        cell, number = waiting.pop()
        for side, start, end in cells[cell][number].openings:
            for other_start, other_end, other_cell, other_number in openings[side]:
                other = (other_cell, other_number)
                if other not in reached and other_start < end and start < other_end:
                    reached.add(other)
                    waiting.append(other)
    connected: dict[Cell, set[int]] = {cell: set() for cell in cells}
    for cell, number in reached:
        connected[cell].add(number)
    return connected


def land_in_cell(
    cell: Cell, connected_water: Iterable[BaseGeometry], obstacles: Iterable[BaseGeometry] = ()
) -> BaseGeometry:
    """Everything that is not connected water, and all that stands in the water."""
    open_water = shapely.difference(join(connected_water), join(obstacles), grid_size=1)
    return shapely.difference(cell.square, only_areas(open_water), grid_size=1)


def _linked_water(
    cell: Cell, sea: BaseGeometry, inland_water: list[BaseGeometry]
) -> list[BaseGeometry]:
    """Leave out the many lakes that touch no sea, no side of the cell and no other such water.

    They would be dropped later anyway, and joining them takes most of the time.
    """
    if not inland_water:
        return []
    way_out = shapely.union(sea, cell.square.boundary)
    tree = shapely.STRtree(inland_water)
    reached = set(tree.query(way_out, predicate="dwithin", distance=1).tolist())
    neighbors: dict[int, list[int]] = defaultdict(list)
    for one, other in tree.query(inland_water, predicate="dwithin", distance=1).T.tolist():
        neighbors[one].append(other)
    waiting = list(reached)
    while waiting:
        new = set(neighbors[waiting.pop()]) - reached
        reached |= new
        waiting += new
    return [inland_water[number] for number in sorted(reached)]


def _overlaps(sea: BaseGeometry, part: BaseGeometry) -> bool:
    return bool(shapely.relate_pattern(sea, part, INSIDES_MEET))


def _openings(cell: Cell, water: BaseGeometry) -> list[tuple[Side, int, int]]:
    # Islands never run along a side, or the water would not be all around them.
    [outline] = rings_of(shapely.Polygon(shapely.get_exterior_ring(water)))
    return [
        (side, int(min(piece)), int(max(piece)))
        for side, _, along in pieces_on_sides(cell, outline)
        for piece in along
    ]
