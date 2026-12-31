"""Water and dams from a small made up OpenStreetMap file."""

from pathlib import Path

import pytest
import shapely

from weather_router_map import land
from weather_router_map.cell_store import CellStore
from weather_router_map.cells import Cell
from weather_router_map.inland_water import join_extracts, read_great_lakes, read_inland_water
from weather_router_map.land_file import UNITS_PER_DEG
from weather_router_map.sea import CellSources, water_in_cell

CELL = Cell(41, -82)


def osm_file(folder: Path, name: str, *ways: tuple[int, list[tuple[float, float]], str]) -> Path:
    """Each way has a number, its corners as longitude and latitude, and its tags as key=value."""
    nodes, lines = [], []
    for number, corners, tags in ways:
        refs = []
        # The last corner of a closed outline is the first one again.
        for place, (lon, lat) in enumerate(corners):
            ref = number * 100 + (0 if corners[place] == corners[0] else place)
            if ref not in refs:
                nodes.append(f'<node id="{ref}" version="1" lon="{lon}" lat="{lat}"/>')
            refs.append(ref)
        inner = "".join(f'<nd ref="{ref}"/>' for ref in refs)
        for tag in tags.split():
            key, value = tag.split("=")
            inner += f'<tag k="{key}" v="{value}"/>'
        lines.append(f'<way id="{number}" version="1">{inner}</way>')
    file = folder / f"{name}.osm"
    file.write_text(f'<osm version="0.6">{"".join(nodes)}{"".join(lines)}</osm>')
    return file


def box(west: float, south: float, east: float, north: float) -> list[tuple[float, float]]:
    return [(west, south), (east, south), (east, north), (west, north), (west, south)]


RIVER = (1, box(-81.605, 41.3, -81.595, 41.6), "natural=water water=river")
DAM = (2, [(-81.61, 41.4), (-81.59, 41.4)], "waterway=dam")
POND = (3, box(-81.3, 41.3, -81.2, 41.4), "natural=water water=pond")
SMALL_LOCK = (4, box(-81.5, 41.3, -81.4999, 41.3001), "natural=water water=lock")
SMALL_LAKE = (5, box(-81.4, 41.3, -81.3999, 41.3001), "natural=water")


@pytest.fixture
def water_file(tmp_path: Path) -> Path:
    # Both sides of a border have the river.
    extracts = [
        osm_file(tmp_path, "one", RIVER, DAM, POND),
        osm_file(tmp_path, "two", RIVER, SMALL_LOCK, SMALL_LAKE),
    ]
    return join_extracts(extracts, tmp_path / "work")


def test_rivers_locks_and_dams_are_read_once_and_ponds_are_not(water_file: Path) -> None:
    shapes = list(read_inland_water(water_file))
    middles = sorted(
        (is_dam, round(shape.centroid.x / UNITS_PER_DEG, 2)) for shape, is_dam in shapes
    )
    assert middles == [(False, -81.6), (False, -81.5), (True, -81.6)]


def test_a_dam_cuts_the_river(water_file: Path) -> None:
    shapes = list(read_inland_water(water_file))
    # The sea is south of 41.35, so the river north of the dam at 41.4 has no way out.
    dry = shapely.intersection(
        CELL.square,
        shapely.transform(shapely.box(-82, 41.35, -81, 42), lambda d: d * UNITS_PER_DEG),
    )
    parts, links = water_in_cell(
        CELL,
        CellSources(
            land=[dry],
            inland_water=[shape for shape, is_dam in shapes if not is_dam],
            barriers=[shape for shape, is_dam in shapes if is_dam],
        ),
    )

    def is_sea(lat_deg: float) -> bool:
        point = shapely.Point(-81.6 * UNITS_PER_DEG, lat_deg * UNITS_PER_DEG)
        [part] = [link for shape, link in zip(parts, links, strict=True) if shape.contains(point)]
        return part.is_sea

    assert is_sea(41.38)
    assert not is_sea(41.5)


def test_a_missing_great_lake_stops_the_build(water_file: Path) -> None:
    with pytest.raises(ValueError, match="0 of the 6 lakes"):
        read_great_lakes(water_file)


def test_rivers_near_a_great_lake_are_kept_far_from_the_sea(
    water_file: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lake = CELL.next_to(1, 0)
    monkeypatch.setattr(land, "read_great_lakes", lambda _: [lake.square])
    store = CellStore(tmp_path / "cells")
    store.clear()
    land._store_inland_water(water_file, {CELL: False, lake: False}, store)
    assert len(store.read("inland", CELL)) == 2
    assert len(store.read("barrier", CELL)) == 1
