"""Reads depths, dangers and structures from NOAA's electronic charts (ENC, format S-57)."""

import math
import os
import xml.etree.ElementTree as ElementTree
import zipfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import numpy.typing as npt
import pyogrio
import shapely
from shapely.geometry.base import BaseGeometry

from weather_router_map.cells import join, only_areas
from weather_router_map.land_file import UNITS_PER_DEG
from weather_router_map.shore import widen

# Depths on the charts are in tenths of a meter, cut off after that. So the 3 foot line is 0.9, the
# 6 foot line 1.8 and the 12 foot line 3.6, although 12 feet are 3.66 meters. The shallowest level
# comes first.
LEVELS_M = {"shallow-3ft": 0.9, "shallow-6ft": 1.8, "shallow-12ft": 3.6}
DREDGED = "DRGARE"
DANGER_LAYERS = ("OBSTRN", "UWTROC", "WRECKS")  # Obstructions, rocks and wrecks.
# Half the side of the square around a danger. One unit is about 1 meter.
DANGER_REACH_UNITS = 50
# Half the width of a breakwater, pier or quay. More could close the entrance of a harbor.
WALL_REACH_M = 8.0
# A sounding this close to the edge of an area can belong to the next one.
EDGE_UNITS = 5
READ_OPTIONS = (
    "RETURN_PRIMITIVES=OFF,RETURN_LINKAGES=OFF,LNAM_REFS=OFF,"
    "SPLIT_MULTIPOINT=ON,ADD_SOUNDG_DEPTH=ON"
)

type Shapes = npt.NDArray[np.object_]
type Numbers = npt.NDArray[np.float64]
# Takes a layer and one of its columns.
type ReadLayer = Callable[[str, str | None], tuple[Shapes, Numbers]]


@dataclass(frozen=True, order=True)
class ChartName:
    """The most detailed chart comes first in order."""

    scale: int  # 12000 means 1:12000.
    name: str
    file: str


@dataclass(frozen=True)
class Chart:
    """Shapes in land file units. The dictionaries have one entry per level."""

    coverage: BaseGeometry
    deep_enough: dict[str, BaseGeometry]
    dangers: dict[str, BaseGeometry]


def active_charts(catalog: Path, charts: Path) -> list[ChartName]:
    """List the charts in the zip file, without the ones NOAA has cancelled."""
    with zipfile.ZipFile(charts) as archive:
        files = {Path(name).stem: name for name in archive.namelist() if name.endswith(".000")}
    active = [
        ChartName(int(cell.findtext("cscale", "")), name, files[name])
        for cell in ElementTree.parse(catalog).getroot().iter("cell")
        if cell.findtext("status") == "Active" and (name := cell.findtext("name", "")) in files
    ]
    if not active:
        raise ValueError(f"No active charts in {catalog}.")
    return sorted(active)


def read_chart(charts: Path, chart: ChartName) -> Chart:
    os.environ["OGR_S57_OPTIONS"] = READ_OPTIONS
    path = f"/vsizip/{charts}/{chart.file}"
    layers = {str(name) for name, _ in pyogrio.list_layers(path)}

    def read(layer: str, column: str | None) -> tuple[Shapes, Numbers]:
        if layer not in layers:
            return np.array([], dtype=object), np.array([])
        columns = [] if column is None else [column]
        _, _, shapes, values = pyogrio.raw.read(path, layer=layer, columns=columns)
        numbers = values[0].astype(np.float64) if column else np.full(len(shapes), np.nan)
        has_shape = np.array([shape is not None for shape in shapes], dtype=bool)
        in_units = shapely.transform(
            shapely.from_wkb(shapes[has_shape]), lambda degrees: degrees * UNITS_PER_DEG
        )
        return in_units, numbers[has_shape]

    return chart_from_layers(read)


def chart_from_layers(read: ReadLayer) -> Chart:
    """Sort out what is deep and what is dangerous. An unknown number is not a number here."""
    outlines, is_covered = read("M_COVR", "CATCOV")
    dredged, dredged_to_m = read(DREDGED, "DRVAL1")
    areas = [read("DEPARE", "DRVAL1"), (dredged, dredged_to_m)]
    dangers = [read(layer, "VALSOU") for layer in DANGER_LAYERS]
    soundings, sounded_m = read("SOUNDG", "DEPTH")
    structures = _structures(read)
    deep_enough: dict[str, BaseGeometry] = {}
    closed: dict[str, BaseGeometry] = {}
    for level, least in LEVELS_M.items():
        # An area without a depth does not count as deep, and neither does a hole in the chart.
        deep = join([shape for shapes, depth_m in areas for shape in shapes[depth_m >= least]])
        # Written this way around, a danger of unknown depth is in as well.
        found = [danger for shapes, depth_m in dangers for danger in shapes[~(depth_m >= least)]]
        found += _soundings_in(deep, soundings[sounded_m < least])
        deep_enough[level] = deep
        closed[level] = join([*structures, *close_dangers(found, dredged[dredged_to_m >= least])])
    return Chart(join(outlines[is_covered == 1]), deep_enough, closed)


def _soundings_in(deep: BaseGeometry, soundings: Shapes) -> list[BaseGeometry]:
    """A few charts have a shallow sounding in an area that they call deeper. Trust the sounding."""
    shapely.prepare(deep)
    inside = soundings[shapely.contains(deep, soundings)]
    return [point for point in inside if deep.boundary.distance(point) > EDGE_UNITS]


def _structures(read: ReadLayer) -> list[BaseGeometry]:
    """What stands in the water. Charts draw it on top of the depths, which go on below it."""
    islets, _ = read("LNDARE", None)
    platforms, _ = read("OFSPLF", None)
    walls, _ = read("SLCONS", None)
    # Islands with an outline need no square, because the depth areas leave them out.
    small = [islet for islet in islets if islet.area == 0]
    return [around_danger(shape) for shape in [*small, *platforms]] + [
        widen(wall, WALL_REACH_M, wall.centroid.y / UNITS_PER_DEG) for wall in walls
    ]


def close_dangers(dangers: list[BaseGeometry], channels: Shapes) -> list[BaseGeometry]:
    """Close the water around each danger.

    A rock on the bank must not close the dredged channel next to it, which is surveyed.
    """
    tree = shapely.STRtree(channels)
    closed = []
    for danger in dangers:
        shape = around_danger(danger)
        for number in tree.query(shape, predicate="intersects"):
            if not channels[number].intersects(danger):
                shape = only_areas(shapely.difference(shape, channels[number]))
        closed.append(shape)
    return closed


def around_danger(danger: BaseGeometry) -> BaseGeometry:
    """A square of about 100 meters, or the whole outline if that is larger."""
    west, south, east, north = danger.bounds
    middle_lon, middle_lat = (west + east) / 2, (south + north) / 2
    # A degree of longitude is shorter than one of latitude.
    reach_east = DANGER_REACH_UNITS / math.cos(math.radians(middle_lat / UNITS_PER_DEG))
    square = shapely.box(
        middle_lon - reach_east,
        middle_lat - DANGER_REACH_UNITS,
        middle_lon + reach_east,
        middle_lat + DANGER_REACH_UNITS,
    )
    if danger.geom_type == "Point":
        return square
    # A line has no area, so it gets a width.
    return shapely.union(square, shapely.buffer(danger, 5) if danger.area == 0 else danger)
