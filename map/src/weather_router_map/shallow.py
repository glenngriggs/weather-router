"""Builds the files of water too shallow for the boat, in the format of the land files.

Land on the charts is part of the shallow areas. Its coast is then not repeated in these files,
and the only lines left are the ones where deep enough water ends.
"""

import json
import pickle
import shutil
from collections import defaultdict
from functools import partial
from pathlib import Path

import shapely
from shapely.geometry.base import BaseGeometry

from weather_router_map.areas import CHART_AREAS, outlines_in_cells
from weather_router_map.cells import Cell, cut_into_cells, join, only_areas, polygons_in
from weather_router_map.charts import LEVELS_M, Chart, ChartName, active_charts, read_chart
from weather_router_map.land import write_land_files
from weather_router_map.land_file import UNITS_PER_DEG
from weather_router_map.shore import CellShore, shore_of_cell
from weather_router_map.workers import workers

COVERAGE_FILE = "coverage.json"
# Good enough to say which chart was used, and it keeps the file small.
COVERAGE_TOLERANCE_UNITS = 100

type Shores = dict[str, CellShore]
# The scale of the chart, where 12000 means 1:12000.
type AreasByScale = dict[int, BaseGeometry]


def write_shallow_files(charts: Path, catalog: Path, work_folder: Path, out: Path) -> None:
    """Write one folder per level, and one file that says which waters are charted."""
    store = work_folder / "charts"
    shutil.rmtree(store, ignore_errors=True)
    area_in_cells = outlines_in_cells(CHART_AREAS.values())
    with workers() as pool:
        names = active_charts(catalog, charts)
        cut = partial(_cut_chart, charts, store, frozenset(area_in_cells))
        for _ in pool.imap_unordered(cut, names, chunksize=10):
            pass
        done = list(pool.imap_unordered(partial(_shallow_shores, store), area_in_cells.items()))
    shores = {cell: of_cell for cell, of_cell, _ in done}
    for level in LEVELS_M:
        of_level = {cell: shores[cell][level] for cell in sorted(shores)}
        write_land_files(
            {cell: shore for cell, shore in of_level.items() if shore.has_land}, out / level
        )
    write_coverage([charted for _, _, charted in done], out / COVERAGE_FILE)


def write_coverage(charted_in_cells: list[AreasByScale], file: Path) -> None:
    """Write the charted waters as GeoJSON, with the scale of the best chart there."""
    parts: dict[int, list[BaseGeometry]] = defaultdict(list)
    for charted in charted_in_cells:
        for scale, area in charted.items():
            parts[scale].append(area)
    scales = sorted(parts)
    areas = [shapely.union_all(parts[scale], grid_size=1) for scale in scales]
    simple = shapely.simplify(areas, COVERAGE_TOLERANCE_UNITS)
    in_degrees = shapely.transform(simple, lambda units: units / UNITS_PER_DEG)
    features = [
        {
            "type": "Feature",
            "properties": {"scale": scale},
            "geometry": shapely.geometry.mapping(area),
        }
        for scale, area in zip(scales, in_degrees, strict=True)
    ]
    file.write_text(json.dumps({"type": "FeatureCollection", "features": features}))


def shallow_in_cell(area: BaseGeometry, charts: list[Chart], level: str) -> BaseGeometry:
    """Ask the most detailed chart first, and each next one only where the others are blank."""
    left = area
    shallow: list[BaseGeometry] = []
    for chart in charts:
        here = _overlap(left, chart.coverage)
        shallow += polygons_in(shapely.difference(here, chart.deep_enough[level], grid_size=1))
        shallow += polygons_in(_overlap(here, chart.dangers[level]))
        left = only_areas(shapely.difference(left, chart.coverage, grid_size=1))
    return shapely.union_all(shallow, grid_size=1)


def charted_in_cell(area: BaseGeometry, charts: list[tuple[int, Chart]]) -> AreasByScale:
    """Where each scale is the best there is. What is left over has no chart at all."""
    left = area
    charted: dict[int, list[BaseGeometry]] = defaultdict(list)
    for scale, chart in charts:
        charted[scale] += polygons_in(_overlap(left, chart.coverage))
        left = only_areas(shapely.difference(left, chart.coverage, grid_size=1))
    return {scale: join(parts) for scale, parts in charted.items() if parts}


def _overlap(one: BaseGeometry, other: BaseGeometry) -> BaseGeometry:
    return only_areas(shapely.intersection(one, other, grid_size=1))


def _cut_chart(charts: Path, store: Path, wanted: frozenset[Cell], name: ChartName) -> None:
    """Write down the part of a chart in each cell."""
    chart = read_chart(charts, name)
    for cell in cut_into_cells(polygons_in(chart.coverage)).keys() & wanted:
        square = cell.square
        part = Chart(
            coverage=_overlap(chart.coverage, square),
            deep_enough={
                level: _overlap(area, square) for level, area in chart.deep_enough.items()
            },
            dangers={level: _overlap(area, square) for level, area in chart.dangers.items()},
        )
        folder = _cell_folder(store, cell)
        folder.mkdir(parents=True, exist_ok=True)
        (folder / f"{name.scale:08}-{name.name}.pickle").write_bytes(pickle.dumps(part))


def _shallow_shores(
    store: Path, item: tuple[Cell, BaseGeometry]
) -> tuple[Cell, Shores, AreasByScale]:
    cell, area = item
    # The scale comes first in the file name, so the most detailed chart comes first here.
    files = sorted(_cell_folder(store, cell).glob("*.pickle"))
    charts: list[Chart] = [pickle.loads(file.read_bytes()) for file in files]
    shores = {
        level: shore_of_cell(cell, shallow_in_cell(area, charts, level)) for level in LEVELS_M
    }
    scales = [int(file.name.partition("-")[0]) for file in files]
    return cell, shores, charted_in_cell(area, list(zip(scales, charts, strict=True)))


def _cell_folder(store: Path, cell: Cell) -> Path:
    return store / f"{cell.south_deg}_{cell.west_deg}"
