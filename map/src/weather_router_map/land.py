"""Builds the land files, and the land shapes for the base map, from the sources."""

import json
from collections import defaultdict
from collections.abc import Iterator
from functools import partial
from pathlib import Path

import numpy as np
import numpy.typing as npt
import pyogrio
import shapely
from shapely.geometry.base import BaseGeometry

from weather_router_map.areas import DETAILED_AREAS, RIVER_REACH_CELLS, grow
from weather_router_map.cell_store import CellStore
from weather_router_map.cells import WORLD, Cell, cells_around, cut_into_cells
from weather_router_map.inland_water import read_great_lakes, read_inland_water
from weather_router_map.land_file import UNITS_PER_DEG, LandTile, Line, encode_land_file
from weather_router_map.obstacles import WALL_REACH_M, read_obstacles
from weather_router_map.sea import (
    CellSources,
    WaterLinks,
    connected_to_sea,
    land_in_cell,
    water_in_cell,
)
from weather_router_map.shore import (
    CellShore,
    far_shore_of_cell,
    shore_of_cell,
    shore_on_sides,
    widen,
)
from weather_router_map.tiles import TILE_DEG, Tile, sort_into_tiles
from weather_router_map.workers import workers

# So close to the coast, simplifying it could change which side the corner is on.
CORNER_CLEARANCE_UNITS = 10
# More than a rough coast moves, so that it never gets to a corner that was left alone.
CORNER_REACH_M = 300

# In square land file units, about 4000 square meters. Smaller islets are widened a little,
# because simplifying the coast could take them away, and so could a lake that is drawn over them.
SMALL_ISLET_UNITS = 5_000
SHAPES_AT_ONCE = 100_000
FULL_LAND_LAYER = "land-polygons-complete-4326/land_polygons.shp"


def shores_of_the_world(
    full_land: Path, water_file: Path, obstacle_files: list[Path], work_folder: Path
) -> dict[Cell, CellShore]:
    """Return the simplified coast of every cell that has land."""
    store = CellStore(work_folder / "cells")
    store.clear()
    detailed = {cell for area in DETAILED_AREAS.values() for cell in area.cells()}
    # Each step runs in a process of its own, because only then all its memory comes back.
    with workers(1) as pool:
        land_units = pool.apply(store_land, (full_land, detailed, store))
    has_sea = {cell: land_units.get(cell, 0) < cell.square.area for cell in detailed}
    with workers(1) as pool:
        pool.apply(_store_inland_water, (water_file, has_sea, store))
    with workers(1) as pool:
        pool.apply(_store_obstacles, (obstacle_files, detailed, store))
    with workers() as pool:
        links = dict(pool.imap_unordered(partial(_store_water_parts, store), sorted(detailed)))
        connected = connected_to_sea(links)
        shores = dict(pool.imap_unordered(partial(_detailed_shore, store), connected.items()))
        filled = pool.apply(fill_corners, (store, land_units.keys() - detailed, detailed))
        far = sorted((land_units.keys() | filled) - detailed)
        shores.update(pool.imap_unordered(partial(far_shore, store), far, chunksize=50))
    return {cell: shore for cell, shore in sorted(shores.items()) if shore.has_land}


def write_land_files(
    shores: dict[Cell, CellShore], folder: Path, only: set[Tile] | None = None
) -> None:
    """Write the tiles of these cells, or only some of them.

    A coast along the edge of a tile is in the tile next to it too, which may have land of its own
    that is not in these cells.
    """
    lines: list[Line] = [line for shore in shores.values() for line in shore.lines]
    lines_in_tiles = sort_into_tiles([*lines, *shore_on_sides(shores.values())])
    land_corners = {
        Tile(cell.south_deg, cell.west_deg)
        for cell, shore in shores.items()
        if cell.south_deg % TILE_DEG == 0 and cell.west_deg % TILE_DEG == 0 and shore.corner_is_land
    }
    folder.mkdir(parents=True, exist_ok=True)
    # A tile that is all land has no lines, but it needs a file to say so.
    names = []
    found = lines_in_tiles.keys() | land_corners
    for tile in sorted(found if only is None else found & only):
        land_tile = LandTile(
            tile.south_deg, tile.west_deg, tile in land_corners, lines_in_tiles.get(tile, [])
        )
        _check_corner(land_tile)
        (folder / f"{tile.name}.bin").write_bytes(encode_land_file(land_tile))
        names.append(tile.name)
    (folder / "tiles.json").write_text(json.dumps(names))


def _check_corner(tile: LandTile) -> None:
    corner = shapely.Point(tile.west_deg * UNITS_PER_DEG, tile.south_deg * UNITS_PER_DEG)
    for line in tile.lines:
        if shapely.dwithin(shapely.LineString(line), corner, CORNER_CLEARANCE_UNITS):
            raise ValueError(f"The corner of tile {tile.south_deg}, {tile.west_deg} is on a coast.")


def store_land(full_land: Path, detailed: set[Cell], store: CellStore) -> dict[Cell, float]:
    """Write down the land of every cell, and return how much each one has."""
    land_units: dict[Cell, float] = defaultdict(float)
    for shapes in _read_full_land(full_land):
        for cell, pieces in cut_into_cells(shapes).items():
            store.add("land", cell, pieces)
            land_units[cell] += sum(piece.area for piece in pieces)
            if cell in detailed:
                islets = [piece for piece in pieces if piece.area < SMALL_ISLET_UNITS]
                lat_deg = cell.south_deg + 0.5
                store.add(
                    "obstacle", cell, [widen(islet, WALL_REACH_M, lat_deg) for islet in islets]
                )
    return dict(land_units)


def _store_obstacles(files: list[Path], detailed: set[Cell], store: CellStore) -> None:
    for cell, shapes in cut_into_cells(read_obstacles(files)).items():
        if cell in detailed:
            store.add("obstacle", cell, shapes)


def _store_inland_water(water_file: Path, has_sea: dict[Cell, bool], store: CellStore) -> None:
    lakes = cut_into_cells(read_great_lakes(water_file))
    for cell, shapes in lakes.items():
        store.add("lake", cell, shapes)
    with_sea = {cell for cell, is_sea in has_sea.items() if is_sea}
    near_sea = grow(with_sea | lakes.keys(), RIVER_REACH_CELLS) & has_sea.keys()
    for shape, is_barrier in read_inland_water(water_file):
        cells = cells_around(shape) & near_sea
        if is_barrier or len(cells) <= 1:
            for cell in cells:
                store.add("barrier" if is_barrier else "inland", cell, [shape])
            continue
        for cell, pieces in cut_into_cells([shape]).items():
            if cell in near_sea:
                store.add("inland", cell, pieces)


def _store_water_parts(store: CellStore, cell: Cell) -> tuple[Cell, list[WaterLinks]]:
    sources = CellSources(
        land=store.read("land", cell),
        inland_water=store.read("inland", cell),
        great_lakes=store.read("lake", cell),
        barriers=store.read("barrier", cell),
    )
    shapes, links = water_in_cell(cell, sources)
    store.add("water", cell, shapes)
    return cell, links


def _detailed_shore(store: CellStore, item: tuple[Cell, set[int]]) -> tuple[Cell, CellShore]:
    cell, connected = item
    water = store.read("water", cell)
    land = land_in_cell(cell, [water[number] for number in connected], store.read("obstacle", cell))
    return cell, shore_of_cell(cell, land)


def fill_corners(store: CellStore, far: set[Cell], detailed: set[Cell]) -> set[Cell]:
    """Where rough land comes close to the corner of a tile, make the corner land on all sides.

    The rough coast could run through the corner otherwise. Return the cells that got land.
    """
    filled = set()
    corners = {
        corner
        for cell in far
        for corner in (cell, cell.next_to(0, 1), cell.next_to(1, 0), cell.next_to(1, 1))
        if corner.south_deg % TILE_DEG == 0 and corner.west_deg % TILE_DEG == 0
    }
    for corner in corners:
        squares = _squares_around(corner)
        if squares.keys() & detailed:
            continue
        if any(
            square.intersects(shape)
            for cell, square in squares.items()
            for shape in store.read("land", cell)
        ):
            for cell, square in squares.items():
                store.add("land", cell, [square])
                filled.add(cell)
    return filled


def _squares_around(corner: Cell) -> dict[Cell, BaseGeometry]:
    """A square in each of the four cells that meet at the south west corner of this one."""
    squares = {}
    for north, east in ((0, 0), (0, -1), (-1, 0), (-1, -1)):
        cell = corner.next_to(north, east)
        if not WORLD.south_deg <= cell.south_deg < WORLD.north_deg:
            continue
        middle = shapely.Point(
            (cell.west_deg - east) * UNITS_PER_DEG, (cell.south_deg - north) * UNITS_PER_DEG
        )
        around = shapely.envelope(widen(middle, CORNER_REACH_M, corner.south_deg))
        squares[cell] = shapely.intersection(around, cell.square, grid_size=1)
    return squares


def far_shore(store: CellStore, cell: Cell) -> tuple[Cell, CellShore]:
    return cell, far_shore_of_cell(cell, store.read("land", cell))


def _read_full_land(file: Path) -> Iterator[list[BaseGeometry]]:
    """Give the land of the whole world in parts, in land file units."""
    path = f"/vsizip/{file}/{FULL_LAND_LAYER}"
    for start in range(0, pyogrio.read_info(path)["features"], SHAPES_AT_ONCE):
        _, _, shapes, _ = pyogrio.raw.read(
            path, columns=[], skip_features=start, max_features=SHAPES_AT_ONCE
        )
        yield list(shapely.transform(shapely.from_wkb(shapes), _in_units))


def _in_units(points_deg: npt.NDArray[np.float64]) -> npt.NDArray[np.float64]:
    units: npt.NDArray[np.float64] = (
        np.clip(points_deg, WORLD.degrees[:2], WORLD.degrees[2:]) * UNITS_PER_DEG
    )
    return units
