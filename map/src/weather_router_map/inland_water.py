"""Reads rivers, lakes, lagoons and dams from OpenStreetMap extracts.

The OpenStreetMap coastline stops at some point in every tidal river, and it leaves the Great
Lakes out. These shapes fill in what is missing.
"""

import heapq
import os
from collections.abc import Iterator
from pathlib import Path

import osmium
import shapely
from osmium.filter import IdFilter, TagFilter
from osmium.geom import WKBFactory
from osmium.osm import (
    ALL,
    NODE,
    RELATION,
    WAY,
    Area,
    Changeset,
    Node,
    Relation,
    Way,
    osm_entity_bits,
)
from shapely.geometry.base import BaseGeometry

from weather_router_map.land_file import UNITS_PER_DEG
from weather_router_map.workers import workers

GREAT_LAKES_RELATIONS = {
    1205149: "Michigan",
    1205151: "Huron",
    1206310: "Ontario",
    4039486: "Superior",
    4039900: "Erie",
    4228055: "St Clair",
}
WATER_TAGS = (("natural", "water"), ("waterway", "riverbank"), ("waterway", "dock"))
BARRIER_TAGS = (("waterway", "dam"), ("waterway", "weir"), ("waterway", "waterfall"))
# Nobody sails to these, and there are millions of them.
CLOSED_WATER = {
    "basin",
    "fish_pass",
    "fountain",
    "moat",
    "pond",
    "pool",
    "reflecting_pool",
    "reservoir",
    "wastewater",
}
LINKS = {"canal", "harbour", "lagoon", "lock", "river", "stream", "tidal_channel"}
# In square land file units. At 45 north this is about 2 hectares.
SMALLEST_LAKE_UNITS = 23_000
# By default the library reads far ahead, which takes another 0.5 GB and is not faster.
READ_AHEAD_LIMITS = {
    "OSMIUM_MAX_INPUT_QUEUE_SIZE": "2",
    "OSMIUM_MAX_OSMDATA_QUEUE_SIZE": "2",
    "OSMIUM_POOL_THREADS": "2",
    "MALLOC_ARENA_MAX": "1",
}
type FileItem = Node | Way | Relation | Area | Changeset
type FileOrder = tuple[int, int]


def join_extracts(extracts: list[Path], work_folder: Path) -> Path:
    """Write all water and dams to one file, so that lakes on a border are in one piece."""
    work_folder.mkdir(parents=True, exist_ok=True)
    water_files = [work_folder / f"water-{extract.name}" for extract in extracts]
    joined = work_folder / "water-all.osm.pbf"
    # A step needs about 2 GB, and only a process that ends gives all of it back.
    os.environ.update(READ_AHEAD_LIMITS)
    for extract, water_file in zip(extracts, water_files, strict=True):
        with workers(1) as pool:
            pool.apply(_keep_water, (extract, water_file))
    with workers(1) as pool:
        pool.apply(_merge, (water_files, joined))
    return joined


def read_great_lakes(water_file: Path) -> list[BaseGeometry]:
    # The library numbers an area made from a relation this way.
    area_ids = [2 * relation + 1 for relation in GREAT_LAKES_RELATIONS]
    lakes = [
        _area_shape(area)
        for area in _areas(water_file, IdFilter(GREAT_LAKES_RELATIONS), IdFilter(area_ids))
    ]
    if len(lakes) != len(GREAT_LAKES_RELATIONS):
        raise ValueError(f"Found {len(lakes)} of the {len(GREAT_LAKES_RELATIONS)} lakes.")
    return lakes


def read_inland_water(water_file: Path) -> Iterator[tuple[BaseGeometry, bool]]:
    """Give each shape in land file units, and whether it is a dam or a waterfall."""
    wanted = TagFilter(*WATER_TAGS, *BARRIER_TAGS)
    for area in _areas(water_file, wanted, wanted):
        try:
            shape = _area_shape(area)
        except RuntimeError:
            # Some shapes in OpenStreetMap have a broken outline. One bad pond must not stop us.
            source = "way" if area.from_way() else "relation"
            print(f"Left out OpenStreetMap {source} {area.orig_id()}: its outline is broken.")
            continue
        if _may_lead_anywhere(area, shape):
            yield shape, _is_barrier(area)
    ways = _with_places(water_file, NODE | WAY)
    for way in ways.with_filter(TagFilter(*BARRIER_TAGS)):
        if isinstance(way, Way):
            yield _in_units(WKBFactory().create_linestring(way)), True


def _file_order(item: FileItem) -> FileOrder:
    return "nwr".index(item.type_str()), item.id


def _keep_water(extract: Path, water_file: Path) -> Path:
    """Copy water and dams, and the points they are made of, to a much smaller file."""
    wanted = TagFilter(*WATER_TAGS, *BARRIER_TAGS)
    objects = osmium.FileProcessor(os.fspath(extract), WAY | RELATION).with_filter(wanted)
    with osmium.BackReferenceWriter(
        os.fspath(water_file), ref_src=os.fspath(extract), overwrite=True
    ) as writer:
        for item in objects:
            if item.tags.get("water") not in CLOSED_WATER:
                writer.add(item)
    return water_file


def _merge(water_files: list[Path], joined: Path) -> None:
    """Both sides of a border have the same water. The files are in order, so it comes together."""
    in_order = heapq.merge(
        *(osmium.FileProcessor(os.fspath(file)) for file in water_files), key=_file_order
    )
    last = None
    with osmium.SimpleWriter(os.fspath(joined), overwrite=True) as writer:
        for item in in_order:
            if _file_order(item) != last:
                last = _file_order(item)
                writer.add(item)


def _areas(
    file: Path, wanted_relations: IdFilter | TagFilter, wanted_areas: IdFilter | TagFilter
) -> Iterator[Area]:
    objects = _with_places(file, ALL)
    objects = objects.with_areas(wanted_relations).with_filter(wanted_areas)
    return (item for item in objects if isinstance(item, Area))


def _with_places(file: Path, kinds: osm_entity_bits) -> osmium.FileProcessor:
    """Look up the points of each shape in a file on disk. In memory they take over 2 GB."""
    index = file.with_name("points.index")
    index.unlink(missing_ok=True)
    return osmium.FileProcessor(os.fspath(file), kinds).with_locations(f"sparse_file_array,{index}")


def _may_lead_anywhere(area: Area, shape: BaseGeometry) -> bool:
    """A small piece can be the link between two parts of a river. A small lake is just that."""
    if _is_barrier(area) or area.tags.get("water") in LINKS or area.tags.get("lock") == "yes":
        return True
    return bool(shape.area >= SMALLEST_LAKE_UNITS)


def _is_barrier(area: Area) -> bool:
    return any(area.tags.get(key) == value for key, value in BARRIER_TAGS)


def _area_shape(area: Area) -> BaseGeometry:
    return _in_units(WKBFactory().create_multipolygon(area))


def _in_units(wkb_hex: str) -> BaseGeometry:
    return shapely.transform(shapely.from_wkb(wkb_hex), lambda degrees: degrees * UNITS_PER_DEG)
