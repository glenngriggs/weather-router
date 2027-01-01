"""Puts the land into the files of shallow water, so that the site can use them in its place.

The charts leave out Canada, some rivers and most things that only OpenStreetMap knows. Without the
land of the land files a boat could start in the middle of Toronto.
"""

import json
from collections import defaultdict
from functools import partial
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry.base import BaseGeometry

from weather_router_map.cells import Box, Cell, join, only_areas
from weather_router_map.coast import Coast, CoastPieces, Place, crossings
from weather_router_map.land import write_land_files
from weather_router_map.land_file import UNITS_PER_DEG, Line, decode_land_file
from weather_router_map.shore import CellShore, shore_of_cell
from weather_router_map.tiles import TILE_DEG, Tile
from weather_router_map.workers import workers


def write_with_land(shallow: Path, land: Path, out: Path) -> dict[Cell, CellShore]:
    """Write every tile of the shallow water again, with the land in it.

    Where there is no such tile, the one of the land is right as it is. What comes back is the
    shallow water without the land, to draw it.
    """
    names: list[str] = json.loads((shallow / "tiles.json").read_text())
    tiles = {Tile(*map(int, name.split("_"))) for name in names}
    cells: dict[Tile, set[Cell]] = defaultdict(set)
    for tile in tiles:
        for cell in _cells_of(tile):
            # A coast runs along the edge of a tile only if the land stops there. To know that, the
            # cells on the other side are needed too.
            for near in (cell.next_to(north, east) for north in (-1, 0, 1) for east in (-1, 0, 1)):
                cells[_tile_of(near)].add(near)
    with workers() as pool:
        done = pool.imap_unordered(partial(_shores, shallow, land), sorted(cells.items()))
        found = dict(sorted(pair for pairs in done for pair in pairs))
    write_land_files({cell: closed for cell, (closed, _) in found.items()}, out, tiles)
    return {cell: only_shallow for cell, (_, only_shallow) in found.items()}


def _shores(
    shallow: Path, land: Path, item: tuple[Tile, set[Cell]]
) -> list[tuple[Cell, tuple[CellShore, CellShore]]]:
    """The coast of all that is closed in each cell, and that of the shallow water alone."""
    tile, cells = item
    land_in_cells = areas_in_tile(land, tile, cells)
    shallow_in_cells = areas_in_tile(shallow, tile, cells)
    nothing = shapely.Polygon()
    shores = []
    for cell in sorted(cells):
        dry, wet = land_in_cells.get(cell, nothing), shallow_in_cells.get(cell, nothing)
        only_shallow = only_areas(shapely.difference(wet, dry, grid_size=1))
        # Both coasts are simple already.
        closed_shore, shallow_shore = (
            shore_of_cell(cell, area, tolerance_m=0) for area in (join([dry, wet]), only_shallow)
        )
        shores.append((cell, (closed_shore, shallow_shore)))
    return shores


def areas_in_tile(folder: Path, tile: Tile, cells: set[Cell]) -> dict[Cell, BaseGeometry]:
    """The closed areas in some cells of a tile, made from its coastlines again."""
    file = folder / f"{tile.name}.bin"
    if not file.exists():
        return {}
    coast = Coast(folder)
    lines: dict[Cell, list[Line]] = defaultdict(list)
    for line in decode_land_file(file.read_bytes()).lines:
        # No coastline goes on past a whole degree, so its middle says where it is.
        west, south = ((line.min(axis=0) + line.max(axis=0)) // (2 * UNITS_PER_DEG)).tolist()
        lines[Cell(south, west)].append(line)
    return {cell: _closed_in_cell(coast, cell, lines[cell]) for cell in cells}


def _closed_in_cell(coast: Coast, cell: Cell, lines: list[Line]) -> BaseGeometry:
    """Cut the cell along its coastlines. Each one has land on one side and water on the other."""
    edges = [cell.square.boundary, *(shapely.LineString(line) for line in lines)]
    faces = shapely.get_parts(shapely.polygonize([shapely.union_all(edges)]))
    points = shapely.get_coordinates(shapely.point_on_surface(faces)).tolist()
    pieces = CoastPieces(
        starts=np.concatenate([np.empty((0, 2), np.int64), *(line[:-1] for line in lines)]),
        ends=np.concatenate([np.empty((0, 2), np.int64), *(line[1:] for line in lines)]),
    )
    first_lon, first_lat = points[0]
    first_is_land = coast.is_land(Place("", first_lat / UNITS_PER_DEG, first_lon / UNITS_PER_DEG))

    def is_closed(lon: float, lat: float) -> bool:
        """Count the coastlines from the first point, because counting in the whole tile is slow."""
        south, north = sorted((first_lat, lat))
        west, east = sorted((first_lon, lon))
        count = crossings(pieces, along=1, fixed=first_lon, start=south, end=north)
        count += crossings(pieces, along=0, fixed=lat, start=west, end=east)
        return first_is_land != (count % 2 == 1)

    return shapely.union_all(
        [face for face, point in zip(faces, points, strict=True) if is_closed(*point)]
    )


def _cells_of(tile: Tile) -> list[Cell]:
    west, south = tile.west_deg, tile.south_deg
    return list(Box(west, south, west + TILE_DEG, south + TILE_DEG).cells())


def _tile_of(cell: Cell) -> Tile:
    return Tile(
        cell.south_deg // TILE_DEG * TILE_DEG,
        cell.west_deg // TILE_DEG * TILE_DEG,
    )
