"""Writes made up land to files and counts coastlines from the corner, as the engine does."""

from pathlib import Path

import pytest
import shapely
from shapely.geometry.base import BaseGeometry

from weather_router_map import known_channels, known_places
from weather_router_map.cell_store import CellStore
from weather_router_map.cells import Cell, cut_into_cells
from weather_router_map.check import check_coast
from weather_router_map.coast import Coast, Place
from weather_router_map.land import write_land_files
from weather_router_map.land_file import UNITS_PER_DEG
from weather_router_map.shore import shore_of_cell


def write_coast(land: list[BaseGeometry], folder: Path) -> Coast:
    in_units = [shapely.transform(shape, lambda deg: deg * UNITS_PER_DEG) for shape in land]
    shores = {
        cell: shore_of_cell(cell, shapely.union_all(shapes))
        for cell, shapes in cut_into_cells(in_units).items()
    }
    write_land_files(shores, folder)
    return Coast(folder)


# A mainland that covers a whole tile, with a lake across a tile edge and an island in that lake.
# The date line runs through a second land.
MAINLAND = shapely.box(-1, -1, 12, 12)
LAKE = shapely.box(4.99, 6.99, 5.01, 7.01)
ISLAND = shapely.box(4.995, 6.995, 5.005, 7.005)
FIJI = [shapely.box(178, 1, 180, 3), shapely.box(-180, 1, -179, 3)]


@pytest.fixture(scope="module")
def coast(tmp_path_factory: pytest.TempPathFactory) -> Coast:
    land = [MAINLAND.difference(LAKE), ISLAND, *FIJI]
    return write_coast(land, tmp_path_factory.mktemp("land"))


@pytest.mark.parametrize(
    ("lat_deg", "lon_deg", "is_land"),
    [
        (1, 1, True),  # In a tile that is all land.
        (7, 4.992, False),  # In the lake, on both sides of the tile edge.
        (7, 5.008, False),
        (7.008, 5, False),  # Exactly on the tile edge.
        (7, 5, True),  # On the island, exactly on the tile edge.
        (7, 4.997, True),
        (7, 5.003, True),
        (9, 5, True),
        (11, 13, False),
        (30, 30, False),  # In a tile without a file.
        (2, 179, True),
        (2, 180, True),
        (2, -179.5, True),
        (2, -178.5, False),
        (4, 179, False),
    ],
)
def test_land_and_water(coast: Coast, lat_deg: float, lon_deg: float, is_land: bool) -> None:
    assert coast.is_land(Place("", lat_deg, lon_deg)) == is_land


def test_a_way_goes_around_the_island(coast: Coast) -> None:
    west, east = Place("", 7, 4.992), Place("", 7, 5.008)
    assert coast.widest_way(west, east, margin_deg=1) == 100


def test_there_is_no_way_over_land(coast: Coast) -> None:
    lake, sea = Place("", 7, 4.992), Place("", 7, 13)
    assert coast.widest_way(lake, sea, margin_deg=1) is None


def test_shapes_of_a_cell_come_back_from_disk(tmp_path: Path) -> None:
    store = CellStore(tmp_path / "cells")
    store.clear()
    store.add("land", Cell(-1, 2), [LAKE])
    store.add("land", Cell(-1, 2), [ISLAND, MAINLAND])
    assert store.read("land", Cell(-1, 2)) == [LAKE, ISLAND, MAINLAND]
    assert store.read("lake", Cell(-1, 2)) == []


def test_a_world_without_land_fails_the_check(tmp_path: Path) -> None:
    write_land_files({}, tmp_path)
    assert "land: Manhattan" in check_coast(tmp_path)


def test_a_coast_at_the_corner_of_a_tile_stops_the_build(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="corner"):
        write_coast([shapely.box(5.00002, 5.00002, 6, 6)], tmp_path)


def test_every_known_place_is_listed_once() -> None:
    places = [*known_places.LAND, *known_places.WATER, *known_channels.NOT_CHARTED]
    assert len({(place.lat_deg, place.lon_deg) for place in places}) == len(places)
