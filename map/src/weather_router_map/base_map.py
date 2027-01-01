"""Builds the map behind the routes: our own land, with names and lakes from Protomaps."""

import gzip
import json
import subprocess
import sys
from collections import defaultdict
from collections.abc import Iterator
from pathlib import Path

import numpy as np
import shapely
from pmtiles.reader import MmapSource, Reader, all_tiles
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer
from shapely.geometry.base import BaseGeometry

from weather_router_map.cells import Cell
from weather_router_map.land_file import UNITS_PER_DEG
from weather_router_map.map_tiles import compress, decode, encode, enlarge, pick_layers
from weather_router_map.shore import CellShore
from weather_router_map.workers import workers

# One step in a tile of this zoom is at most 10 meters.
MAX_ZOOM = 10
WORLD_NAMES_ZOOM = 6
# Joining a whole continent takes far too much memory.
BLOCK_DEG = 5
TIPPECANOE_TIMEOUT_S = 3600

type TilePlace = tuple[int, int, int]  # Zoom, column, row.

ATTRIBUTION = (
    '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>, '
    '<a href="https://protomaps.com">Protomaps</a>'
)
METADATA = {
    "name": "Weather router base map",
    "description": "Land, lakes, places and borders from OpenStreetMap, under the ODbL",
    "attribution": ATTRIBUTION,
    "type": "baselayer",
    "vector_layers": [
        {"id": "earth", "fields": {}},
        {"id": "water", "fields": {"kind": "String", "name": "String", "name:en": "String"}},
        {
            "id": "places",
            "fields": {
                "kind": "String",
                "kind_detail": "String",
                "name": "String",
                "name:en": "String",
                "min_zoom": "Number",
                "population_rank": "Number",
            },
        },
        {"id": "boundaries", "fields": {"kind": "String"}},
    ],
}


def write_base_map(
    shores: dict[Cell, CellShore],
    world_names: Path,
    region_names: Path,
    work_folder: Path,
    out: Path,
) -> None:
    work_folder.mkdir(parents=True, exist_ok=True)
    earth = write_area_tiles(shores, work_folder)
    names = _name_tiles(world_names, region_names)
    with earth.open("rb") as earth_file, out.open("wb") as out_file:
        land_tiles = {
            zxy_to_tileid(*place): gzip.decompress(tile)
            for place, tile in all_tiles(MmapSource(earth_file))
        }
        writer = Writer(out_file)
        for tile_id in sorted(land_tiles.keys() | names.keys()):
            # Two tiles with different layers can simply be joined end to end.
            tile = land_tiles.get(tile_id, b"") + names.get(tile_id, b"")
            writer.write_tile(tile_id, compress(tile))
        writer.finalize(
            {
                "tile_type": TileType.MVT,
                "tile_compression": Compression.GZIP,
                "min_lon_e7": -1_800_000_000,
                "min_lat_e7": -850_000_000,
                "max_lon_e7": 1_800_000_000,
                "max_lat_e7": 850_000_000,
                "center_zoom": 0,
                "center_lon_e7": 0,
                "center_lat_e7": 0,
            },
            METADATA,
        )


def write_area_tiles(shores: dict[Cell, CellShore], work_folder: Path) -> Path:
    """Cut the land, or what counts as land in these files, into map tiles. The layer is `earth`."""
    blocks: dict[tuple[int, int], list[tuple[Cell, CellShore]]] = defaultdict(list)
    for cell, shore in shores.items():
        blocks[cell.south_deg // BLOCK_DEG, cell.west_deg // BLOCK_DEG].append((cell, shore))
    shapes_file = work_folder / "earth.geojsonl"
    with workers() as pool, shapes_file.open("w") as stream:
        for features in pool.imap_unordered(_land_features, blocks.values()):
            stream.write(features)
    tiles_file = work_folder / "earth.pmtiles"
    subprocess.run(
        [
            Path(sys.executable).with_name("tippecanoe"),
            "--quiet",
            "--force",
            "--read-parallel",
            "--layer=earth",
            f"--maximum-zoom={MAX_ZOOM}",
            "--simplify-only-low-zooms",
            "--no-tiny-polygon-reduction-at-maximum-zoom",
            "--no-feature-limit",
            "--no-tile-size-limit",
            f"--temporary-directory={work_folder}",
            f"--output={tiles_file}",
            shapes_file,
        ],
        check=True,
        timeout=TIPPECANOE_TIMEOUT_S,
    )
    return tiles_file


def _land_features(block: list[tuple[Cell, CellShore]]) -> str:
    """The land of some neighboring cells in one piece, as one line of GeoJSON per shape."""
    whole = shapely.union_all([land_from_shore(cell, shore) for cell, shore in block])
    in_degrees = shapely.transform(whole, lambda units: units / UNITS_PER_DEG)
    return "".join(
        json.dumps(
            {
                "type": "Feature",
                "properties": {"kind": "earth"},
                "geometry": shapely.geometry.mapping(shape),
            }
        )
        + "\n"
        for shape in shapely.get_parts(in_degrees)
    )


def land_from_shore(cell: Cell, shore: CellShore) -> BaseGeometry:
    """Fill in the land again from its simplified coast, so that map and routes agree."""
    outline = [shapely.LineString(line) for line in shore.lines]
    for side, ends in shore.land_ends_on_sides.items():
        for start, end in ends.reshape(-1, 2).tolist():
            line = side.line(start, end)
            if side.is_west and side.cell.west_deg < cell.west_deg:
                # The east side of the last cell before the date line.
                line = line + np.array([360 * UNITS_PER_DEG, 0])
            outline.append(shapely.LineString(line))
    return shapely.build_area(shapely.union_all(outline, grid_size=1))


def _name_tiles(world_names: Path, region_names: Path) -> dict[int, bytes]:
    """Return a tile for every place with names, lakes or borders, down to the last zoom.

    Outside the detailed areas the tiles of zoom 6 are enlarged, so that names do not vanish
    when the user zooms in.
    """
    tiles: dict[TilePlace, bytes] = {}
    with workers() as pool:
        world = _tiles_between(world_names, 0, WORLD_NAMES_ZOOM)
        region = _tiles_between(region_names, WORLD_NAMES_ZOOM + 1, MAX_ZOOM)
        for source in (world, region):
            tiles.update(pool.imap_unordered(_picked, source, chunksize=50))
        by_zoom: dict[int, list[TilePlace]] = defaultdict(list)
        for place in tiles:
            by_zoom[place[0]].append(place)
        for zoom in range(WORLD_NAMES_ZOOM, MAX_ZOOM):
            missing = [
                (parent, tiles[parent], (column, row))
                for parent in by_zoom[zoom]
                if tiles[parent]
                for column in (0, 1)
                for row in (0, 1)
                if _child(parent, column, row) not in tiles
            ]
            for place, tile in pool.imap_unordered(_enlarged, missing, chunksize=50):
                tiles[place] = tile
                by_zoom[zoom + 1].append(place)
    return {zxy_to_tileid(*place): tile for place, tile in tiles.items() if tile}


def _tiles_between(
    file: Path, first_zoom: int, last_zoom: int
) -> Iterator[tuple[TilePlace, bytes]]:
    with file.open("rb") as stream:
        source = MmapSource(stream)
        if Reader(source).header()["tile_compression"] != Compression.GZIP:
            raise ValueError(f"The tiles in {file} are not compressed with gzip.")
        for place, tile in all_tiles(source):
            if first_zoom <= place[0] <= last_zoom:
                yield place, tile


def _picked(item: tuple[TilePlace, bytes]) -> tuple[TilePlace, bytes]:
    place, tile = item
    layers = pick_layers(gzip.decompress(tile))
    return place, encode(layers) if layers else b""


def _enlarged(item: tuple[TilePlace, bytes, tuple[int, int]]) -> tuple[TilePlace, bytes]:
    parent, tile, (column, row) = item
    layers = enlarge(decode(tile), column, row)
    return _child(parent, column, row), encode(layers) if layers else b""


def _child(parent: TilePlace, column: int, row: int) -> TilePlace:
    zoom, parent_column, parent_row = parent
    return zoom + 1, 2 * parent_column + column, 2 * parent_row + row
