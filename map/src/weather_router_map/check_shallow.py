"""Compares the files of shallow water with the charts, without the code that made them.

Against the charts it looks up single points and never joins or cuts a shape. So a mistake in how
the files are made shows up here instead of being made twice.
"""

import json
import os
import random
import xml.etree.ElementTree as ElementTree
import zipfile
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass
from functools import lru_cache
from itertools import chain, pairwise
from pathlib import Path

import numpy as np
import numpy.typing as npt
import pyogrio
import shapely
from shapely.geometry.base import BaseGeometry

from weather_router_map.areas import CHART_AREAS
from weather_router_map.cells import Box, polygons_in
from weather_router_map.coast import Coast, Place
from weather_router_map.known_channels import CHANNELS, NOT_CHARTED, SHOALS
from weather_router_map.known_places import STRUCTURES
from weather_router_map.land_file import UNITS_PER_DEG
from weather_router_map.shallow import COVERAGE_FILE
from weather_router_map.tiles import TILE_DEG, Tile
from weather_router_map.with_land import areas_in_tile

# Folder, and the least depth in meters that stays open. The shallowest one comes first.
LEVELS = (("shallow-3ft", 0.9), ("shallow-6ft", 1.8), ("shallow-12ft", 3.6))
# Longitude and latitude of the south west and north east corner.
REGIONS = {
    "Great Lakes": (-92.5, 41.3, -76, 49),
    "Maine to New York": (-74.3, 40.4, -66.9, 45.2),
    "New Jersey to Georgia": (-81.6, 30.7, -74, 40.4),
    "Florida": (-83, 24.4, -79.8, 30.7),
    "Gulf Coast": (-97.6, 26, -83, 30.8),
    "Puerto Rico and the Virgin Islands": (-67.9, 17.6, -64.4, 18.7),
    "West Coast": (-125, 32.6, -117, 49),
    "South coast of Alaska": (-170, 51.5, -130.5, 61.5),
    "Hawaii": (-160.6, 18.8, -154.7, 22.4),
}
POINTS_PER_REGION = 240
# Around a danger the files are closed on purpose, up to the corner of the square.
DANGER_SQUARE_CORNER_M = 90
DANGER_REACH_M = 35
# Simplifying moves an edge by up to 5 meters.
EDGE_M = 8
CHANNEL_MARGIN_DEG = 0.1
STRUCTURE_LAYERS = ["LNDARE", "SLCONS", "OFSPLF"]
# The outlines of the charts are simplified by up to 100 meters.
COVERAGE_EDGE_DEG = 0.002


@dataclass(frozen=True)
class RawChart:
    """The parts of a chart that matter here, in degrees."""

    covered: BaseGeometry
    depth_areas: npt.NDArray[np.object_]
    shallow_ends_m: npt.NDArray[np.float64]
    dangers: npt.NDArray[np.object_]
    danger_depths_m: npt.NDArray[np.float64]
    structures: npt.NDArray[np.object_]
    soundings: npt.NDArray[np.float64]  # Longitude, latitude, depth.


class Charts:
    """All active charts, read when needed."""

    def __init__(self, charts: Path, catalog: Path) -> None:
        self._zip = charts
        with zipfile.ZipFile(charts) as archive:
            files = {Path(name).stem: name for name in archive.namelist() if name.endswith(".000")}
        self._found: list[tuple[int, str]] = []
        frames = []
        for cell in ElementTree.parse(catalog).getroot().iter("cell"):
            corners = [
                (float(vertex.findtext("long", "")), float(vertex.findtext("lat", "")))
                for vertex in cell.iter("vertex")
            ]
            if cell.findtext("status") != "Active" or not corners:
                continue
            self._found.append((int(cell.findtext("cscale", "")), files[cell.findtext("name", "")]))
            frames.append(shapely.box(*shapely.MultiPoint(corners).bounds))
        self._frames = shapely.STRtree(frames)

    def near(self, shape: BaseGeometry) -> list[str]:
        """The charts whose frame touches a shape, the most detailed one first."""
        numbers = self._frames.query(shape, predicate="intersects").tolist()
        return [file for _, file in sorted(self._found[number] for number in numbers)]

    @lru_cache(maxsize=100)  # noqa: B019 There is only one of these objects.
    def read(self, file: str) -> RawChart:
        os.environ["OGR_S57_OPTIONS"] = "SPLIT_MULTIPOINT=ON,ADD_SOUNDG_DEPTH=ON"
        path = f"/vsizip/{self._zip}/{file}"
        covered, kinds = _read(path, ["M_COVR"], "CATCOV")
        depth_areas, shallow_ends = _read(path, ["DEPARE", "DRGARE"], "DRVAL1")
        dangers, danger_depths = _read(path, ["OBSTRN", "UWTROC", "WRECKS"], "VALSOU")
        structures, _ = _read(path, STRUCTURE_LAYERS, None)
        points, depths = _read(path, ["SOUNDG"], "DEPTH")
        return RawChart(
            shapely.union_all(covered[kinds == 1]),
            depth_areas,
            shallow_ends,
            dangers,
            danger_depths,
            structures[shapely.area(structures) == 0],
            np.column_stack((shapely.get_x(points), shapely.get_y(points), depths)),
        )

    def scale_at(self, lon_deg: float, lat_deg: float) -> int | None:
        file = self.best_at(lon_deg, lat_deg)
        return next((scale for scale, name in self._found if name == file), None)

    def best_at(self, lon_deg: float, lat_deg: float) -> str | None:
        """The most detailed chart that covers a point."""
        point = shapely.Point(lon_deg, lat_deg)
        covering = (file for file in self.near(point) if self.read(file).covered.intersects(point))
        return next(covering, None)


def _read(
    path: str, layers: list[str], column: str | None
) -> tuple[npt.NDArray[np.object_], npt.NDArray[np.float64]]:
    there = {str(name) for name, _ in pyogrio.list_layers(path)}
    shapes: list[BaseGeometry] = []
    values: list[float] = []
    for layer in layers:
        if layer in there:
            columns = [column] if column else []
            _, _, found, numbers = pyogrio.raw.read(path, layer=layer, columns=columns)
            shapes += list(shapely.from_wkb(found))
            values += numbers[0].tolist() if column else [0] * len(found)
    has_shape = [shape is not None for shape in shapes]
    return np.array(shapes, dtype=object)[has_shape], np.array(values, dtype=np.float64)[has_shape]


def chart_says_deep(chart: RawChart, lon_deg: float, lat_deg: float, least_m: float) -> bool:
    point = shapely.Point(lon_deg, lat_deg)
    here = chart.shallow_ends_m[shapely.intersects(chart.depth_areas, point)]
    return bool(len(here)) and bool((here >= least_m).all())


def nearest_m(shapes: npt.NDArray[np.object_], lon_deg: float, lat_deg: float) -> float:
    """Distance in meters, right only for short distances, which is all we need."""
    if len(shapes) == 0:
        return float("inf")
    squeeze = np.array([np.cos(np.radians(lat_deg)), 1]) * 111_195
    near = shapely.transform(shapes, lambda points: (points - (lon_deg, lat_deg)) * squeeze)
    return float(shapely.distance(near, shapely.Point(0, 0)).min())


def check_soundings(charts: Charts, files: dict[str, Coast], region: str) -> Iterator[str]:
    """Take random soundings on both sides of each level. Give one line per level and miss."""
    chosen = random.Random(region)
    soundings = _random_soundings(charts, REGIONS[region], chosen)
    for folder, least_m in LEVELS:
        counts: Counter[str] = Counter()
        misses = []
        for lon_deg, lat_deg, depth_m, file in soundings:
            is_open = not files[folder].is_land(Place("", lat_deg, lon_deg))
            side = "shallower" if depth_m < least_m else "deeper"
            counts[f"{side} and {'open' if is_open else 'closed'}"] += 1
            chart = charts.read(file)
            miss = find_miss(chart, lon_deg, lat_deg, least_m, is_open)
            # Right at the edge of a shallow area the sounding belongs to that area.
            shallow_areas = chart.depth_areas[~(chart.shallow_ends_m >= least_m)]
            is_at_edge = nearest_m(shallow_areas, lon_deg, lat_deg) <= EDGE_M
            if miss is None and is_open and depth_m < least_m and not is_at_edge:
                miss = f"open like the chart's depth area, but the sounding is {depth_m} m"
            if miss:
                misses.append(f"MISS {folder} at {lat_deg:.5f}, {lon_deg:.5f}: {miss}")
        numbers = ", ".join(f"{count} {kind}" for kind, count in sorted(counts.items()))
        yield f"{region}, {folder}: {len(soundings)} soundings, {numbers}, {len(misses)} misses"
        yield from misses


def find_miss(
    chart: RawChart, lon_deg: float, lat_deg: float, least_m: float, is_open: bool
) -> str | None:
    """Say what is wrong if the file does not agree with the chart at this point."""
    is_deep = chart_says_deep(chart, lon_deg, lat_deg, least_m)
    dangers = chart.dangers[~(chart.danger_depths_m >= least_m)]
    danger_m = nearest_m(dangers, lon_deg, lat_deg)
    # A danger drawn as an area is closed as it is drawn, without a square around it.
    points = dangers[shapely.get_type_id(dangers) == shapely.GeometryType.POINT]
    if is_open and (danger_m == 0 or nearest_m(points, lon_deg, lat_deg) < DANGER_REACH_M):
        return f"open, {danger_m:.0f} m from a danger"
    structure_m = nearest_m(chart.structures, lon_deg, lat_deg)
    if is_open and structure_m < EDGE_M / 2:
        return f"open, {structure_m:.0f} m from a structure"
    if is_open == is_deep:
        return None
    shoals = np.asarray(shapely.points(chart.soundings[chart.soundings[:, 2] < least_m][:, :2]))
    shoal_m = nearest_m(shoals, lon_deg, lat_deg)
    if is_deep and min(danger_m, structure_m, shoal_m) < DANGER_SQUARE_CORNER_M:
        return None
    # The nearest area of the kind that the file shows here.
    areas = chart.depth_areas[(chart.shallow_ends_m >= least_m) == is_open]
    edge_m = nearest_m(areas, lon_deg, lat_deg)
    if edge_m <= EDGE_M:
        return None
    return f"{'open' if is_open else 'closed'}, against the chart, {edge_m:.0f} m from the edge"


def _random_soundings(
    charts: Charts, corners: tuple[float, float, float, float], chosen: random.Random
) -> list[tuple[float, float, float, str]]:
    """As many below the first level as between each two levels and a little below the last one."""
    bands = list(pairwise([-20.0, *(least_m for _, least_m in LEVELS), 8.0]))
    wanted = POINTS_PER_REGION // len(bands)
    files = charts.near(shapely.box(*corners))
    chosen.shuffle(files)
    found: list[list[tuple[float, float, float, str]]] = [[] for _ in bands]
    west, south, east, north = corners
    for file in files:
        if all(len(band) >= wanted for band in found):
            break
        lon, lat, depth = charts.read(file).soundings.T
        inside = (lon > west) & (lon < east) & (lat > south) & (lat < north)
        for band, (low, high) in zip(found, bands, strict=True):
            numbers = np.flatnonzero(inside & (depth >= low) & (depth < high)).tolist()
            # A few per chart, so that no single harbor decides the result.
            for number in chosen.sample(numbers, min(4, len(numbers))):
                place = float(lon[number]), float(lat[number])
                if len(band) < wanted and charts.best_at(*place) == file:
                    band.append((*place, float(depth[number]), file))
    return [sounding for band in found for sounding in band]


def check_channels(files: dict[str, Coast]) -> Iterator[str]:
    for channel in CHANNELS:
        for folder, least_m in LEVELS:
            if least_m > channel.deepest_level_m:
                continue
            coast = files[folder]
            closed_ends = [end for end in (channel.start, channel.finish) if coast.is_land(end)]
            room_m = coast.widest_way(channel.start, channel.finish, CHANNEL_MARGIN_DEG)
            if closed_ends or room_m is None:
                yield f"MISS {folder} {channel.name}: closed, {len(closed_ends)} ends as well"
            else:
                yield f"{channel.name}, {folder}: open, {room_m} m on both sides"


def check_structures(files: dict[str, Coast]) -> Iterator[str]:
    for place in STRUCTURES:
        for folder, _ in LEVELS:
            is_closed = files[folder].is_land(place)
            yield f"{'' if is_closed else 'MISS '}{place.name}, {folder}: closed is {is_closed}"


def check_coverage(charts: Charts, file: Path) -> Iterator[str]:
    """Look up random points, and some harbors that no NOAA chart shows."""
    features = json.loads(file.read_text())["features"]
    areas = [shapely.geometry.shape(feature["geometry"]) for feature in features]
    scales = [feature["properties"]["scale"] for feature in features]

    def is_right(lon_deg: float, lat_deg: float, scale: int | None) -> bool:
        around = shapely.Point(lon_deg, lat_deg).buffer(COVERAGE_EDGE_DEG)
        near = [found for found, area in zip(scales, areas, strict=True) if area.intersects(around)]
        return scale in near or (scale is None and not shapely.union_all(areas).contains(around))

    for place in NOT_CHARTED:
        if not is_right(place.lon_deg, place.lat_deg, None):
            yield f"MISS coverage: {place.name} has no chart"
    built = shapely.union_all([shapely.Polygon(corners) for corners in CHART_AREAS.values()])
    for region, (west, south, east, north) in REGIONS.items():
        chosen = random.Random(region)
        points = [
            (chosen.uniform(west, east), chosen.uniform(south, north))
            for _ in range(POINTS_PER_REGION)
        ]
        # The files leave out the Bahamas and other waters that these boxes also touch.
        inside = [point for point in points if built.contains(shapely.Point(point))]
        expected = [(*point, charts.scale_at(*point)) for point in inside]
        wrong = [point for point in expected if not is_right(*point)]
        yield f"{region}, coverage: {len(inside)} points, {len(wrong)} wrong"
        yield from (f"MISS coverage {region}: {point}" for point in wrong)


def check_levels(folder: Path) -> Iterator[str]:
    """What is closed at one level has to be closed at each deeper one, apart from rounding."""
    for (name, _), (deeper, _) in pairwise(LEVELS):
        names: list[str] = json.loads((folder / name / "tiles.json").read_text())
        wrong = [place for tile in names for place in only_closed_here(folder, name, deeper, tile)]
        yield f"{name} against {deeper}: {len(names)} tiles, {len(wrong)} places wrong"
        yield from (f"MISS {name}: {place}, closed here but open in {deeper}" for place in wrong)


def only_closed_here(folder: Path, name: str, deeper: str, tile_name: str) -> Iterator[str]:
    south_deg, west_deg = map(int, tile_name.split("_"))
    tile = Tile(south_deg, west_deg)
    cells = set(Box(west_deg, south_deg, west_deg + TILE_DEG, south_deg + TILE_DEG).cells())
    closed, closed_deeper = (areas_in_tile(folder / level, tile, cells) for level in (name, deeper))
    for cell, area in closed.items():
        too_much = shapely.difference(area, closed_deeper.get(cell, shapely.Polygon()), grid_size=1)
        # Both edges were simplified, each in its own way.
        for part in polygons_in(shapely.buffer(too_much, -EDGE_M)):
            if part.is_empty:
                continue
            lon, lat = shapely.point_on_surface(part).coords[0]
            yield f"{lat / UNITS_PER_DEG:.5f}, {lon / UNITS_PER_DEG:.5f}"


def check_shoals(charts: Charts, files: dict[str, Coast]) -> Iterator[str]:
    for shoal in SHOALS:
        frame = shapely.box(shoal.west_deg, shoal.south_deg, shoal.east_deg, shoal.north_deg)
        soundings = [
            (lon_deg, lat_deg, depth_m)
            for file in charts.near(frame)
            for lon_deg, lat_deg, depth_m in charts.read(file).soundings.tolist()
            if shoal.west_deg < lon_deg < shoal.east_deg
            and shoal.south_deg < lat_deg < shoal.north_deg
            and charts.best_at(lon_deg, lat_deg) == file
        ]
        for folder, least_m in LEVELS:
            shallow = [sounding for sounding in soundings if sounding[2] < least_m]
            opened = [s for s in shallow if not files[folder].is_land(Place("", s[1], s[0]))]
            yield f"{shoal.name}, {folder}: {len(shallow)} shallow soundings, {len(opened)} open"
            yield from (f"MISS {folder} {shoal.name}: {sounding}" for sounding in opened)


def check_shallow_files(charts_file: Path, catalog: Path, folder: Path) -> int:
    """Print every result and return the number of misses."""
    charts = Charts(charts_file, catalog)
    files = {name: Coast(folder / name) for name, _ in LEVELS}
    misses = 0
    results = (
        check_levels(folder),
        check_channels(files),
        check_structures(files),
        check_coverage(charts, folder / COVERAGE_FILE),
        check_shoals(charts, files),
        *(check_soundings(charts, files, region) for region in REGIONS),
    )
    for line in chain.from_iterable(results):
        print(line, flush=True)
        misses += line.startswith("MISS")
    return misses
