"""Reads what stands in the water but is not part of the OpenStreetMap coastline.

These are breakwaters, groynes, long piers, lighthouses, islets, bare rocks, platforms, wind
turbines, towers, and the lights and beacons that stand alone.
"""

import json
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from urllib.parse import quote

import shapely
from shapely.geometry.base import BaseGeometry

from weather_router_map.areas import DETAILED_AREAS
from weather_router_map.cells import Box
from weather_router_map.downloads import DownloadError, Source, fetch, is_in_cache
from weather_router_map.land_file import UNITS_PER_DEG
from weather_router_map.shore import widen

OVERPASS = "https://overpass-api.de/api/interpreter"
# The server allows one question at a time and wants a pause between them.
PAUSE_S = 15
BOX_DEG = 10
WALLS = {"breakwater", "groyne", "pier"}
# Asked for each box, by the name that the answers have in the cache.
QUESTIONS = {
    # Short piers are left out, because most of them are private docks on the beach. So are
    # floating ones, which are the pontoons of a marina. A rock with a longer outline is part of
    # the coastline.
    "obstacles": """[out:json][timeout:300][bbox:{south},{west},{north},{east}];
(
nwr[man_made~"^(breakwater|groyne|lighthouse|offshore_platform)$"];
way[man_made=pier][floating!=yes](if:length()>=100);
nwr[place=islet][natural!=coastline];
node[natural~"^(rock|bare_rock|stone)$"];
way[natural~"^(rock|bare_rock)$"](if:length()<500);
);
out geom qt;""",
    # The posts and lateral beacons beside a channel are left out. There are thousands, and they
    # stand so close to narrow channels that they could close them.
    "structures": """[out:json][timeout:300][bbox:{south},{west},{north},{east}];
(
nwr[power=generator]["generator:source"=wind];
nwr["seamark:type"~"^(rock|platform)$"];
nwr["seamark:obstruction:water_level"~"^(dry|part-submerged|covers|awash)$"];
nwr["seamark:wreck:category"~"^(hull|mast)_showing$"];
node["seamark:type"~"^(landmark|light_major|light_minor)$"];
node["seamark:type"~"^beacon_(cardinal|isolated_danger|safe_water|special_purpose)$"];
node[man_made~"^(tower|mast|beacon)$"];
);
out geom qt;""",
}
# These rocks never come out of the water, so they are not land. Every other rock is, also one that
# only shows at low tide or has no note on how high it is.
ALWAYS_UNDER_WATER = {"submerged", "below_mwl"}
# These are at most a few meters wide, and many stand at the edge of a channel.
THIN_STRUCTURES = {"beacon", "mast", "tower"}
THIN_SEAMARKS = ("beacon_", "landmark", "light_")

# Added on each side of a breakwater or pier. More could close the entrance of a harbor. Less could
# get lost when the coast is simplified.
WALL_REACH_M = 8.0
# Rocks and lights stand in open water, so there is room for errors in where they are drawn.
OUTLINE_REACH_M = 20.0
POINT_REACH_M = 30.0
THIN_REACH_M = 15.0


def fetch_obstacles(cache_folder: Path) -> tuple[list[Source], list[Path]]:
    sources = [_source(name, box) for name in QUESTIONS for box in _boxes()]
    files = []
    for source in sources:
        if not is_in_cache(source, cache_folder):
            time.sleep(PAUSE_S)
        file = fetch(source, cache_folder)
        _check_answer(source, file)
        files.append(file)
    return sources, files


def _check_answer(source: Source, file: Path) -> None:
    """Throw a bad answer away, so that the next run asks again."""
    try:
        answer = json.loads(file.read_text())
        # The server reports a question that took too long inside a normal answer.
        problem = answer.get("remark") if "elements" in answer else "there is no list in it"
    except ValueError:
        problem = "it is not JSON"
    if problem:
        file.unlink()
        raise DownloadError(f"The Overpass answer {source.name} is not usable: {problem}")


def read_obstacles(files: list[Path]) -> Iterator[BaseGeometry]:
    """Give each obstacle once, as an area in land file units."""
    seen: set[tuple[str, int]] = set()
    for file in files:
        for element in json.loads(file.read_text())["elements"]:
            key = element["type"], element["id"]
            if key not in seen:
                seen.add(key)
                yield from obstacle_shapes(element)


def obstacle_shapes(element: dict[str, Any]) -> list[BaseGeometry]:
    tags = element["tags"]
    if tags.get("seamark:rock:water_level") in ALWAYS_UNDER_WATER:
        return []
    if element["type"] == "node":
        reach_m = THIN_REACH_M if _is_thin(tags) else POINT_REACH_M
        return [_square(element["lon"], element["lat"], reach_m)]
    reach_m = WALL_REACH_M if tags.get("man_made") in WALLS else OUTLINE_REACH_M
    if element["type"] == "way":
        corners = _units(element["geometry"])
        if corners[0] == corners[-1] and len(corners) > 3 and tags.get("area") != "no":
            return [_widened(shapely.make_valid(shapely.Polygon(corners)), reach_m)]
        return [_widened(shapely.LineString(corners), reach_m)]
    lines = [
        shapely.LineString(_units(member["geometry"]))
        for member in element["members"]
        if member["type"] == "way" and member["role"] != "inner" and len(member["geometry"]) > 1
    ]
    # An outline can be made of several lines.
    areas = shapely.get_parts(shapely.polygonize(lines))
    return [_widened(shape, reach_m) for shape in [*lines, *areas]]


def _is_thin(tags: dict[str, str]) -> bool:
    if tags.get("man_made") in ("lighthouse", "offshore_platform"):
        return False
    # A turbine, or a rock or islet with a beacon on it.
    if not tags.keys().isdisjoint(("natural", "place", "power")):
        return False
    is_thin_seamark = tags.get("seamark:type", "").startswith(THIN_SEAMARKS)
    return is_thin_seamark or tags.get("man_made") in THIN_STRUCTURES


def _square(lon_deg: float, lat_deg: float, reach_m: float) -> BaseGeometry:
    point = shapely.Point(lon_deg * UNITS_PER_DEG, lat_deg * UNITS_PER_DEG)
    return shapely.envelope(_widened(point, reach_m))


def _widened(shape: BaseGeometry, reach_m: float) -> BaseGeometry:
    _, south, _, north = shape.bounds
    return widen(shape, reach_m, (south + north) / 2 / UNITS_PER_DEG)


def _units(points: list[dict[str, float]]) -> list[tuple[float, float]]:
    return [(point["lon"] * UNITS_PER_DEG, point["lat"] * UNITS_PER_DEG) for point in points]


def _source(name: str, box: Box) -> Source:
    west, south, east, north = box.degrees
    question = QUESTIONS[name].format(west=west, south=south, east=east, north=north)
    return Source(
        f"{name}_{south}_{west}", f"{OVERPASS}?data={quote(question)}", file_name="answer.json"
    )


def _boxes() -> list[Box]:
    """The part of each square of 10 by 10 degrees that belongs to the detailed areas."""
    cells = {cell for area in DETAILED_AREAS.values() for cell in area.cells()}
    squares: dict[tuple[int, int], list[tuple[int, int]]] = {}
    for cell in sorted(cells):
        square = cell.south_deg // BOX_DEG, cell.west_deg // BOX_DEG
        squares.setdefault(square, []).append((cell.south_deg, cell.west_deg))
    boxes = []
    for corners in squares.values():
        souths, wests = zip(*corners, strict=True)
        boxes.append(Box(min(wests), min(souths), max(wests) + 1, max(souths) + 1))
    return boxes
