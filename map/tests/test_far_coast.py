"""No land may disappear, neither in the detailed areas nor far from them."""

import zipfile
from pathlib import Path

import numpy as np
import pyogrio
import pytest
import shapely
from shapely.geometry.base import BaseGeometry

from weather_router_map import land
from weather_router_map.cell_store import CellStore
from weather_router_map.cells import Cell
from weather_router_map.coast import Coast, Place
from weather_router_map.land import (
    FULL_LAND_LAYER,
    far_shore,
    fill_corners,
    store_land,
    write_land_files,
)
from weather_router_map.land_file import UNITS_PER_DEG
from weather_router_map.sea import land_in_cell
from weather_router_map.shore import CellShore, far_shore_of_cell, shore_of_cell

CELL = Cell(60, 10)
M = 1 / 1.11195  # In units of latitude.


def ragged_island(lon_deg: float, lat_deg: float, radius_m: float, corners: int) -> BaseGeometry:
    chosen = np.random.default_rng(corners)
    angles = np.linspace(0, 2 * np.pi, corners, endpoint=False)
    radii = radius_m * M * chosen.uniform(0.5, 1, corners)
    lon = lon_deg * UNITS_PER_DEG + 2 * radii * np.cos(angles)
    return shapely.Polygon(np.column_stack((lon, lat_deg * UNITS_PER_DEG + radii * np.sin(angles))))


def open_water(shore: CellShore, cell: Cell) -> BaseGeometry:
    """The part of the cell that has no land in it."""
    land = shapely.build_area(shapely.union_all([shapely.LineString(x) for x in shore.lines]))
    return shapely.difference(cell.square, land)


def test_a_far_coast_has_all_the_land_behind_it() -> None:
    islands = [
        ragged_island(10.5, 60.5, 20_000, 3_000),
        ragged_island(10.1, 60.1, 300, 40),
        ragged_island(10.1, 60.9, 3, 5),
    ]
    shore = far_shore_of_cell(CELL, islands)
    water = open_water(shore, CELL)
    for island in islands:
        assert shapely.intersection(water, island).area == 0
    # It is rough, but not by more than it says.
    assert sum(len(line) for line in shore.lines) < 2_000
    wide = shapely.union_all([shapely.buffer(island, 2 * 230 * M) for island in islands])
    assert wide.contains(shapely.difference(CELL.square, water))


def test_a_detailed_coast_moves_by_less_than_6_meters() -> None:
    lon = np.arange(0, UNITS_PER_DEG + 1, 25)
    coast = np.column_stack((lon, np.rint(50_000 + 60 * np.sin(lon / 90)))).astype(np.int64)
    land = shapely.Polygon([*coast, (UNITS_PER_DEG, 0), (0, 0)])
    [simple] = shore_of_cell(Cell(0, 0), land).lines
    assert len(simple) < len(coast)
    assert shapely.hausdorff_distance(shapely.LineString(simple), shapely.LineString(coast)) < 6


def test_small_islands_reach_the_written_files(tmp_path: Path) -> None:
    detailed, far = Cell(42, -87), Cell(0, -30)
    rock = ragged_island(-86.5, 42.5, 2, 6)
    islets = {detailed: rock, far: ragged_island(-29.5, 0.5, 10, 9)}
    store = CellStore(tmp_path / "cells")
    store.clear()
    store_land(land_archive(list(islets.values()), tmp_path), {detailed}, store)
    near_land = land_in_cell(detailed, [detailed.square], store.read("obstacle", detailed))
    write_land_files(
        dict([(detailed, shore_of_cell(detailed, near_land)), far_shore(store, far)]),
        tmp_path / "land",
    )
    coast = Coast(tmp_path / "land")
    for islet in islets.values():
        middle = islet.representative_point()
        assert coast.is_land(Place("", middle.y / UNITS_PER_DEG, middle.x / UNITS_PER_DEG))
    assert not coast.is_land(Place("", 42.51, -86.5))


def test_land_at_the_corner_of_a_tile_is_land_on_all_sides(tmp_path: Path) -> None:
    store = CellStore(tmp_path / "cells")
    store.clear()
    # 150 meters from a corner on the date line, in one of the four cells only.
    store.add("land", Cell(5, -180), [shapely.box(-17_999_900, 500_100, -17_999_000, 501_000)])
    cells = fill_corners(store, {Cell(5, -180)}, detailed=set())
    assert cells == {Cell(5, -180), Cell(4, -180), Cell(5, 179), Cell(4, 179)}
    write_land_files(dict(far_shore(store, cell) for cell in cells), tmp_path / "land")
    coast = Coast(tmp_path / "land")
    for lat_deg in (4.999, 5.001):
        for lon_deg in (179.999, -179.999):
            assert coast.is_land(Place("", lat_deg, lon_deg))
            assert not coast.is_land(Place("", lat_deg, lon_deg * 0.9999))


def test_every_part_of_the_land_archive_is_read(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(land, "SHAPES_AT_ONCE", 2)
    islands = [ragged_island(lon, -30.5, 500, 12) for lon in (-39.5, -37.5, -35.5, -33.5, -31.5)]
    store = CellStore(tmp_path / "cells")
    store.clear()
    cells = store_land(land_archive(islands, tmp_path), set(), store)
    assert sorted(cell.west_deg for cell in cells) == [-40, -38, -36, -34, -32]


def land_archive(shapes: list[BaseGeometry], folder: Path) -> Path:
    """A zip file like the one from OpenStreetMap, with a few shapes in it."""
    layer = Path(FULL_LAND_LAYER)
    made = folder / layer
    made.parent.mkdir()
    in_degrees = shapely.transform(np.array(shapes), lambda units: units / UNITS_PER_DEG)
    number = [np.arange(len(shapes))]
    pyogrio.raw.write(
        made, shapely.to_wkb(in_degrees), number, ["fid"], geometry_type="Polygon", crs="EPSG:4326"
    )
    archive = folder / "land.zip"
    with zipfile.ZipFile(archive, "w") as files:
        for part in made.parent.iterdir():
            files.write(part, layer.parent / part.name)
    return archive
