import numpy as np

from weather_router_map.land_file import UNITS_PER_DEG, Line
from weather_router_map.tiles import sort_into_tiles


def line(*points_deg: tuple[float, float]) -> Line:
    units: Line = np.rint(np.array(points_deg) * UNITS_PER_DEG).astype(np.int64)
    return units


def names_and_lines(*lines: Line) -> dict[str, list[list[list[int]]]]:
    tiles = sort_into_tiles(lines)
    return {tile.name: [piece.tolist() for piece in pieces] for tile, pieces in tiles.items()}


def test_a_piece_across_an_edge_is_in_both_tiles_and_not_cut() -> None:
    coast = line((-86, 42), (-85.5, 42), (-84.5, 42), (-84, 42), (-83, 42))
    assert names_and_lines(coast) == {
        "40_-90": [coast[:3].tolist()],
        "40_-85": [coast[1:].tolist()],
    }


def test_a_piece_is_in_every_tile_its_bounding_box_touches() -> None:
    # The piece itself never enters the south east tile.
    assert names_and_lines(line((-86, 41), (-84, 49))).keys() == {
        "40_-90",
        "40_-85",
        "45_-90",
        "45_-85",
    }


def test_a_coast_that_leaves_and_returns_is_two_lines() -> None:
    coast = line((1, 1), (2, 1), (7, 1), (8, 1), (7, 2), (2, 2), (1, 2))
    tiles = names_and_lines(coast)
    assert tiles["0_0"] == [coast[:3].tolist(), coast[4:].tolist()]
    assert tiles["0_5"] == [coast[1:6].tolist()]


def test_a_point_on_the_edge_belongs_to_both_tiles() -> None:
    assert names_and_lines(line((4, 1), (5, 1))).keys() == {"0_0", "0_5"}


def test_coast_that_ends_at_the_date_line_is_in_the_tiles_on_both_sides() -> None:
    east = line((179, -17), (180, -17))
    west = line((-180, -17), (-179, -17))
    assert names_and_lines(east).keys() == {"-20_175", "-20_-180"}
    assert names_and_lines(west).keys() == {"-20_175", "-20_-180"}
