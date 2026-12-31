"""A made up chart, given layer by layer as the chart reader does."""

import json
from pathlib import Path

import numpy as np
import pytest
import shapely
from shapely.geometry.base import BaseGeometry

from weather_router_map.cells import Cell
from weather_router_map.charts import Chart, Numbers, Shapes, chart_from_layers
from weather_router_map.land_file import UNITS_PER_DEG
from weather_router_map.shallow import charted_in_cell, shallow_in_cell, write_coverage

CELL = Cell(0, 0)
UNKNOWN = float("nan")


def box(west: float, east: float) -> BaseGeometry:
    return shapely.box(west * UNITS_PER_DEG, 0, east * UNITS_PER_DEG, UNITS_PER_DEG)


def point(lon_deg: float) -> BaseGeometry:
    return shapely.Point(lon_deg * UNITS_PER_DEG, UNITS_PER_DEG / 2)


def chart(**layers: list[tuple[BaseGeometry, float]]) -> Chart:
    def read(layer: str, column: str | None) -> tuple[Shapes, Numbers]:
        found = layers.get(layer, [])
        shapes = np.array([shape for shape, _ in found], dtype=object)
        return shapes, np.array([number for _, number in found], dtype=np.float64)

    return chart_from_layers(read)


def is_closed(chart: Chart, lon_deg: float, level: str) -> bool:
    return bool(shallow_in_cell(CELL.square, [chart], level).contains(point(lon_deg)))


@pytest.mark.parametrize(
    ("depth_m", "closed_at_6ft", "closed_at_12ft"),
    [
        (0, True, True),
        (1.7, True, True),
        (1.8, False, True),
        (3.5, False, True),
        (3.6, False, False),
        (UNKNOWN, True, True),
    ],
)
def test_an_area_is_open_from_its_level_on(
    depth_m: float, closed_at_6ft: bool, closed_at_12ft: bool
) -> None:
    made = chart(M_COVR=[(CELL.square, 1)], DEPARE=[(CELL.square, depth_m)])
    assert is_closed(made, 0.5, "shallow-6ft") == closed_at_6ft
    assert is_closed(made, 0.5, "shallow-12ft") == closed_at_12ft


@pytest.mark.parametrize("layer", ["OBSTRN", "UWTROC", "WRECKS"])
@pytest.mark.parametrize(("depth_m", "is_danger"), [(1, True), (UNKNOWN, True), (2, False)])
def test_rocks_wrecks_and_obstructions_are_closed(
    layer: str, depth_m: float, is_danger: bool
) -> None:
    deep = {"M_COVR": [(CELL.square, 1.0)], "DEPARE": [(CELL.square, 20.0)]}
    made = chart(**deep, **{layer: [(point(0.5), depth_m)]})
    assert is_closed(made, 0.5, "shallow-6ft") == is_danger
    assert not is_closed(made, 0.51, "shallow-6ft")


@pytest.mark.parametrize("layer", ["LNDARE", "SLCONS", "OFSPLF"])
def test_what_stands_in_deep_water_is_closed(layer: str) -> None:
    wall = shapely.LineString([(40_000, 50_000), (60_000, 50_000)])
    deep = {"M_COVR": [(CELL.square, 1.0)], "DEPARE": [(CELL.square, 20.0)]}
    made = chart(**deep, **{layer: [(point(0.2), UNKNOWN), (wall, UNKNOWN)]})
    for level in ("shallow-6ft", "shallow-12ft"):
        assert is_closed(made, 0.2, level)
        assert is_closed(made, 0.45, level)
        assert not is_closed(made, 0.7, level)


def test_a_shallow_sounding_in_a_deep_area_is_closed() -> None:
    deep = {"M_COVR": [(CELL.square, 1.0)], "DEPARE": [(CELL.square, 4.0)]}
    made = chart(**deep, SOUNDG=[(point(0.5), 1.5), (point(0.7), 3.0), (point(0), 1.0)])
    assert is_closed(made, 0.5, "shallow-6ft")
    assert not is_closed(made, 0.7, "shallow-6ft")
    assert is_closed(made, 0.7, "shallow-12ft")
    # On the edge of the area it says nothing new.
    assert not is_closed(made, 0.0001, "shallow-6ft")


def test_an_area_that_a_chart_leaves_out_is_not_charted(tmp_path: Path) -> None:
    harbor = chart(M_COVR=[(box(0, 0.2), 1), (box(0.2, 0.4), 2)])
    coast = chart(M_COVR=[(box(0, 0.5), 1)])
    charted = charted_in_cell(CELL.square, [(10_000, harbor), (80_000, coast)])
    write_coverage([charted], tmp_path / "coverage.json")
    best = {
        feature["properties"]["scale"]: shapely.geometry.shape(feature["geometry"]).bounds
        for feature in json.loads((tmp_path / "coverage.json").read_text())["features"]
    }
    assert best == {10_000: (0, 0, 0.2, 1), 80_000: (0.2, 0, 0.5, 1)}
