"""Small made up shapes, sent through the same steps as the real coast."""

import numpy as np
import shapely
from shapely.geometry.base import BaseGeometry

from weather_router_map.cells import WORLD, Box, Cell, cells_around, cut_into_cells
from weather_router_map.land_file import UNITS_PER_DEG
from weather_router_map.sea import CellSources, connected_to_sea, land_in_cell, water_in_cell
from weather_router_map.shore import CellShore, shore_of_cell, shore_on_sides, simplify


def rectangle(west: float, south: float, east: float, north: float) -> BaseGeometry:
    corners = np.array([[west, south], [east, south], [east, north], [west, north]])
    return shapely.Polygon(corners * UNITS_PER_DEG)


def shores_of(
    area: Box,
    land: list[BaseGeometry],
    inland_water: list[BaseGeometry] | None = None,
    great_lakes: list[BaseGeometry] | None = None,
    barriers: list[BaseGeometry] | None = None,
) -> list[CellShore]:
    land_in, river_in, lake_in = (
        cut_into_cells(shapes or []) for shapes in (land, inland_water, great_lakes)
    )
    water = {
        cell: water_in_cell(
            cell,
            CellSources(
                land=land_in.get(cell, []),
                inland_water=river_in.get(cell, []),
                great_lakes=lake_in.get(cell, []),
                barriers=barriers or [],
            ),
        )
        for cell in area.cells()
    }
    connected = connected_to_sea({cell: links for cell, (_, links) in water.items()})
    return [
        shore_of_cell(cell, land_in_cell(cell, [water[cell][0][number] for number in numbers]))
        for cell, numbers in connected.items()
    ]


def is_crossed(shores: list[CellShore], *points_deg: tuple[float, float]) -> bool:
    way = shapely.LineString(np.array(points_deg) * UNITS_PER_DEG)
    lines = [line for shore in shores for line in shore.lines] + shore_on_sides(shores)
    return any(way.intersects(shapely.LineString(line)) for line in lines)


def assert_closed(shores: list[CellShore]) -> None:
    lines = [line for shore in shores for line in shore.lines] + shore_on_sides(shores)
    ends = np.concatenate([line[[0, -1]] for line in lines])
    _, counts = np.unique(ends, axis=0, return_counts=True)
    assert (counts % 2 == 0).all()


def test_two_lakes_that_share_a_border_are_one_water() -> None:
    lakes = [rectangle(0.2, 0.2, 0.5, 0.8), rectangle(0.5, 0.4, 0.9, 0.6)]
    shores = shores_of(Box(0, 0, 1, 1), [rectangle(0, 0, 1, 1)], great_lakes=lakes)
    assert not is_crossed(shores, (0.3, 0.5), (0.7, 0.5))
    assert is_crossed(shores, (0.3, 0.7), (0.7, 0.7))


def test_a_border_between_lakes_on_the_side_of_a_cell_is_no_coast() -> None:
    lakes = [rectangle(0.2, 0.2, 1, 0.8), rectangle(1, 0.4, 1.9, 0.6)]
    shores = shores_of(Box(0, 0, 2, 1), [rectangle(0, 0, 2, 1)], great_lakes=lakes)
    assert not is_crossed(shores, (0.5, 0.5), (1.5, 0.5))
    # Next to the opening, the end of the first lake runs exactly along the side of the cell.
    assert is_crossed(shores, (0.5, 0.7), (1.5, 0.7))
    assert_closed(shores)


def test_an_island_in_a_lake_is_land() -> None:
    lake = rectangle(0.1, 0.1, 0.9, 0.9).difference(rectangle(0.4, 0.4, 0.6, 0.6))
    shores = shores_of(Box(0, 0, 1, 1), [rectangle(0, 0, 1, 1)], great_lakes=[lake])
    assert is_crossed(shores, (0.2, 0.5), (0.5, 0.5))
    assert not is_crossed(shores, (0.2, 0.5), (0.2, 0.8), (0.8, 0.8), (0.8, 0.5))


def test_a_river_counts_only_when_it_reaches_the_sea() -> None:
    land = [rectangle(0, 0, 3, 1)]
    sea = Box(-1, 0, 3, 1)
    river = [rectangle(0, 0.4, 1.5, 0.5), rectangle(1.5, 0.4, 2.2, 0.5)]
    pond = rectangle(2.5, 0.4, 2.6, 0.5)
    shores = shores_of(sea, land, inland_water=[*river, pond])
    assert not is_crossed(shores, (-0.5, 0.45), (2.1, 0.45))
    assert not is_crossed(shores, (2.4, 0.45), (2.7, 0.45))
    assert_closed(shores)


def test_a_dam_ends_the_river() -> None:
    dam = shapely.LineString(np.array([[1.2, 0.3], [1.2, 0.6]]) * UNITS_PER_DEG)
    shores = shores_of(
        Box(-1, 0, 2, 1),
        [rectangle(0, 0, 2, 1)],
        inland_water=[rectangle(0, 0.4, 1.8, 0.5)],
        barriers=[dam],
    )
    assert not is_crossed(shores, (-0.5, 0.45), (1.1, 0.45))
    assert is_crossed(shores, (1.1, 0.45), (1.3, 0.45))


def test_cells_that_disagree_still_make_a_closed_coast() -> None:
    # The same coast from two sources, 0.01 degree apart where they meet at 1 east.
    west = shore_of_cell(Cell(0, 0), rectangle(0, 0, 1, 0.5))
    east = shore_of_cell(Cell(0, 1), rectangle(1, 0, 2, 0.51))
    [step] = [line for line in shore_on_sides([west, east]) if (line[:, 0] == UNITS_PER_DEG).all()]
    assert step.tolist() == [[100_000, 50_000], [100_000, 51_000]]


def test_land_across_the_date_line_has_no_coast_there() -> None:
    island = [rectangle(179.5, 0.2, 180, 0.8), rectangle(-180, 0.2, -179.5, 0.8)]
    cells = cut_into_cells(island, WORLD)
    shores = [
        shore_of_cell(cell, land_in_cell(cell, [cell.square.difference(shapely.union_all(parts))]))
        for cell, parts in cells.items()
    ]
    assert shore_on_sides(shores) == []


def test_simplifying_moves_the_shore_less_than_the_tolerance() -> None:
    lon = np.arange(0, 50_000, 10)
    wavy = np.column_stack((lon, np.rint(3 * np.sin(lon / 40)))).astype(np.int64)
    [simple] = simplify([wavy], lat_deg=0.5, tolerance_m=5)
    assert len(simple) < len(wavy) / 10
    assert simple[[0, -1]].tolist() == wavy[[0, -1]].tolist()
    assert shapely.hausdorff_distance(shapely.LineString(simple), shapely.LineString(wavy)) <= 5


def test_simplifying_keeps_a_narrow_channel_open() -> None:
    # Two shores 4 meters apart that wind around each other.
    lon = np.arange(0, 5_000, 10)
    south_shore = np.column_stack((lon, np.rint(200 * np.sin(lon / 100)))).astype(np.int64)
    north_shore = south_shore + np.array([0, 4])
    shores = simplify([south_shore, north_shore], lat_deg=0.5, tolerance_m=5)
    assert not shapely.LineString(shores[0]).intersects(shapely.LineString(shores[1]))


def test_a_shape_that_ends_on_the_side_of_a_cell_is_not_in_the_next_one() -> None:
    assert cells_around(rectangle(0.5, 0, 1, 2)) == {Cell(0, 0), Cell(1, 0)}
