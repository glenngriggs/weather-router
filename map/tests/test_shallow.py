"""Made up charts of one square degree, and a made up grid."""

import struct
import zipfile
from pathlib import Path

import numpy as np
import pytest
import shapely
from shapely.geometry.base import BaseGeometry

from weather_router_map import banks
from weather_router_map.banks import GRID_AREA, PER_DEG, keep_corners_clear, shallow_in_cell
from weather_router_map.cells import Box, Cell
from weather_router_map.charts import LEVELS_M, Chart, active_charts, around_danger, close_dangers
from weather_router_map.check_shallow import check_levels
from weather_router_map.coast import Coast, Place
from weather_router_map.land import write_land_files
from weather_router_map.land_file import UNITS_PER_DEG, decode_land_file
from weather_router_map.shallow import shallow_in_cell as shallow_on_charts
from weather_router_map.shore import shore_of_cell
from weather_router_map.with_land import write_with_land

NOTHING = shapely.Polygon()
SIX_FEET = "shallow-6ft"


def rectangle(west: float, south: float, east: float, north: float) -> BaseGeometry:
    return shapely.box(*(np.array([west, south, east, north]) * UNITS_PER_DEG))


def chart(
    coverage: BaseGeometry, deep: BaseGeometry = NOTHING, danger: BaseGeometry = NOTHING
) -> Chart:
    return Chart(coverage, dict.fromkeys(LEVELS_M, deep), dict.fromkeys(LEVELS_M, danger))


def is_closed(shallow: BaseGeometry, lon_deg: float, lat_deg: float) -> bool:
    return bool(shallow.contains(shapely.Point(lon_deg * UNITS_PER_DEG, lat_deg * UNITS_PER_DEG)))


def test_the_most_detailed_chart_counts() -> None:
    harbor = chart(rectangle(0, 0, 0.5, 1), deep=rectangle(0.1, 0.1, 0.5, 0.9))
    # This one says the opposite of the harbor chart, and has a rock on both sides of its edge.
    coast = chart(
        rectangle(0, 0, 1, 1),
        deep=shapely.union(rectangle(0, 0, 0.1, 1), rectangle(0.5, 0, 1, 1)),
        danger=rectangle(0.45, 0.45, 0.55, 0.55),
    )
    shallow = shallow_on_charts(rectangle(0, 0, 1, 1), [harbor, coast], SIX_FEET)
    assert is_closed(shallow, 0.05, 0.5)
    assert not is_closed(shallow, 0.3, 0.5)
    assert not is_closed(shallow, 0.47, 0.5)
    assert is_closed(shallow, 0.53, 0.5)
    assert not is_closed(shallow, 0.8, 0.5)


def test_water_without_a_chart_stays_open_and_a_blank_on_a_chart_is_closed() -> None:
    half = chart(rectangle(0, 0, 0.5, 1))
    shallow = shallow_on_charts(rectangle(0, 0, 1, 1), [half], SIX_FEET)
    assert is_closed(shallow, 0.2, 0.5)
    assert not is_closed(shallow, 0.7, 0.5)


def test_a_rock_far_north_still_gets_a_square_of_100_meters() -> None:
    west, south, east, north = around_danger(shapely.Point(-15_000_000, 6_000_000)).bounds
    assert north - south == 100
    assert round((east - west) * np.cos(np.radians(60))) == 100


def test_a_large_wreck_keeps_its_own_outline() -> None:
    wreck = rectangle(0, 0, 0.01, 0.002)
    assert around_danger(wreck).equals(wreck)


def test_a_rock_on_the_bank_does_not_close_the_dredged_channel() -> None:
    channel = rectangle(0, 0, 1, 0.0005)
    on_the_bank, in_the_channel = shapely.Point(500, 60), shapely.Point(50_000, 25)
    [bank, middle] = close_dangers([on_the_bank, in_the_channel], np.array([channel]))
    assert bank.area > 0
    assert shapely.intersection(bank, channel).area == 0
    assert shapely.intersection(middle, channel).area > 0


def test_the_grid_is_the_right_way_up() -> None:
    cell = Cell(GRID_AREA.south_deg + 1, GRID_AREA.west_deg + 2)
    is_shallow = np.zeros((3 * PER_DEG, 4 * PER_DEG), dtype=bool)
    # The north east quarter of the cell.
    is_shallow[PER_DEG * 3 // 2 : PER_DEG * 2, PER_DEG * 5 // 2 : PER_DEG * 3] = True
    west, south = cell.west_deg, cell.south_deg
    assert shallow_in_cell(is_shallow, cell).equals(
        rectangle(west + 0.5, south + 0.5, west + 1, south + 1)
    )


def test_no_bank_ends_at_the_corner_of_a_tile() -> None:
    corner = 5 * PER_DEG
    is_shallow = np.zeros((2 * corner, 2 * corner), dtype=bool)
    is_shallow[corner, corner] = True
    around = keep_corners_clear(is_shallow)[corner - 2 : corner + 2, corner - 2 : corner + 2]
    assert around.sum() == 4
    assert around[1:3, 1:3].all()


def test_a_bank_in_the_grid_reaches_the_files(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(banks, "GRID_AREA", Box(-76, 21, -74, 23))
    monkeypatch.setattr(banks, "BANKS_AREA", [(-76, 21), (-74, 21), (-74, 23), (-76, 23)])
    heights_m = np.full((2 * PER_DEG, 2 * PER_DEG), -50, dtype=">i4")
    # One square, with its south west corner at 21.5 north and 74.5 west.
    heights_m[PER_DEG // 2, PER_DEG * 3 // 2] = -9
    count = struct.pack(">ii", heights_m.size, heights_m.size)
    grid = tmp_path / "grid.dods"
    grid.write_bytes(b"Dataset {...};\nData:\n" + count + heights_m.tobytes())
    banks.write_banks_files(grid, tmp_path / "banks")
    files = Coast(tmp_path / "banks")
    assert files.is_land(Place("", 21.502, -74.498))
    for lat_deg, lon_deg in ((21.498, -74.498), (21.502, -74.502), (21.502, -74.494)):
        assert not files.is_land(Place("", lat_deg, lon_deg))


def test_cancelled_charts_are_left_out_and_the_most_detailed_comes_first(tmp_path: Path) -> None:
    charts = (("US1", 1_000_000, "Active"), ("US5", 12_000, "Active"), ("US6", 5_000, "Cancelled"))
    with zipfile.ZipFile(tmp_path / "charts.zip", "w") as archive:
        for name, _, _ in charts:
            archive.writestr(f"ENC_ROOT/{name}/{name}.000", "")
    cells = "".join(
        f"<cell><name>{name}</name><cscale>{scale}</cscale><status>{status}</status></cell>"
        for name, scale, status in charts
    )
    (tmp_path / "catalog.xml").write_text(f"<list>{cells}</list>")
    found = active_charts(tmp_path / "catalog.xml", tmp_path / "charts.zip")
    assert [chart.name for chart in found] == ["US5", "US1"]


def test_the_check_finds_water_that_only_the_shallower_level_closes(tmp_path: Path) -> None:
    shoals = {
        "shallow-3ft": rectangle(0.2, 0.2, 0.4, 0.4),
        "shallow-6ft": rectangle(0.20005, 0.1, 0.5, 0.5),  # 5 meters are only rounding.
        "shallow-12ft": rectangle(0.1, 0.1, 0.5, 0.3),
    }
    for level, shoal in shoals.items():
        write_land_files({Cell(0, 0): shore_of_cell(Cell(0, 0), shoal)}, tmp_path / level)
    found = list(check_levels(tmp_path))
    assert [line for line in found if line.startswith("MISS")] == [
        "MISS shallow-6ft: 0.40000, 0.35002, closed here but open in shallow-12ft"
    ]


def test_the_land_is_in_the_shallow_water_where_the_charts_have_none(tmp_path: Path) -> None:
    """Land in two cells, a shoal that overlaps it in one of them, and a lake in the land."""
    island = shapely.difference(rectangle(0.5, 0.2, 1.5, 0.8), rectangle(0.6, 0.4, 0.7, 0.5))
    shoal = rectangle(0.3, 0.1, 0.65, 0.45)
    for name, closed in (("land", island), ("shallow", shoal)):
        cells = [Cell(0, 0), Cell(0, 1)]
        parts = {cell: shapely.intersection(closed, cell.square) for cell in cells}
        shores = {
            cell: shore_of_cell(cell, part) for cell, part in parts.items() if not part.is_empty
        }
        write_land_files(shores, tmp_path / name)
    write_with_land(tmp_path / "shallow", tmp_path / "land", tmp_path / "both")
    both = Coast(tmp_path / "both")
    expected = {
        (0.15, 0.4): True,  # Only shoal.
        (0.3, 0.55): True,  # Both.
        (0.7, 0.6): True,  # Only land.
        (0.7, 1.4): True,  # Only land, in a cell without a shoal.
        (0.42, 0.62): True,  # Shoal over the lake.
        (0.42, 0.68): False,  # The rest of the lake.
        (0.7, 0.4): False,
        (0.9, 1.2): False,
    }
    for (lat_deg, lon_deg), is_closed_there in expected.items():
        assert both.is_land(Place("", lat_deg, lon_deg)) == is_closed_there, (lat_deg, lon_deg)
    assert both.is_crossed(Place("", 0.1, 0.05), Place("", 0.7, 0.35)) is False
    assert both.is_crossed(Place("", 0.2, 0.2), Place("", 0.2, 0.9)) is True


def test_a_tile_without_shallow_water_is_left_to_the_land(tmp_path: Path) -> None:
    """The coast along the edge must not make a tile of the land next to it, without that land."""
    write_land_files(
        {
            Cell(0, 4): shore_of_cell(Cell(0, 4), rectangle(4.5, 0.2, 5, 0.8)),
            Cell(0, 5): shore_of_cell(Cell(0, 5), rectangle(5, 0.2, 5.5, 0.8)),
        },
        tmp_path / "land",
    )
    shoal = {Cell(0, 4): shore_of_cell(Cell(0, 4), rectangle(4.2, 0.2, 4.6, 0.8))}
    write_land_files(shoal, tmp_path / "shallow")
    write_with_land(tmp_path / "shallow", tmp_path / "land", tmp_path / "both")
    assert [file.name for file in (tmp_path / "both").glob("*.bin")] == ["0_0.bin"]
    both = Coast(tmp_path / "both")
    # The land goes on in the other tile, so no coast runs along the edge.
    tile = decode_land_file((tmp_path / "both" / "0_0.bin").read_bytes())
    edge = 5 * UNITS_PER_DEG
    assert not any((line[:, 0] == edge).all() for line in tile.lines)
    assert both.is_land(Place("", 0.5, 4.9))
