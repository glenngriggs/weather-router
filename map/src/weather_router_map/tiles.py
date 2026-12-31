"""Sorts coastlines into the 5 by 5 degree tiles of the land files."""

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass

import numpy as np

from weather_router_map.land_file import UNITS_PER_DEG, Line
from weather_router_map.runs import runs_of_true

TILE_DEG = 5
TILE_UNITS = TILE_DEG * UNITS_PER_DEG
COLUMNS = 360 // TILE_DEG
ROWS = 180 // TILE_DEG


@dataclass(frozen=True, order=True)
class Tile:
    """Named after its south west corner."""

    south_deg: int
    west_deg: int

    @property
    def name(self) -> str:
        return f"{self.south_deg}_{self.west_deg}"


def sort_into_tiles(lines: Iterable[Line]) -> dict[Tile, list[Line]]:
    """Give each tile every piece of coast whose bounding box touches it, uncut."""
    tiles: dict[Tile, list[Line]] = defaultdict(list)
    for line in lines:
        for tile, piece in _pieces(line):
            tiles[tile].append(piece)
    return dict(tiles)


def _pieces(line: Line) -> Iterable[tuple[Tile, Line]]:
    corner_units = np.array([-180, -90]) * UNITS_PER_DEG
    from_corner = line - corner_units
    low = np.minimum(from_corner[:-1], from_corner[1:])
    high = np.maximum(from_corner[:-1], from_corner[1:])
    # A piece that only touches the edge of a tile belongs to that tile as well.
    first = -(-low // TILE_UNITS) - 1
    last = high // TILE_UNITS
    for column in range(first[:, 0].min(), last[:, 0].max() + 1):
        in_column = (first[:, 0] <= column) & (column <= last[:, 0])
        for row in range(first[:, 1].min(), last[:, 1].max() + 1):
            touches = in_column & (first[:, 1] <= row) & (row <= last[:, 1])
            if not touches.any() or not 0 <= row < ROWS:
                continue
            # East of 180 degrees the tiles start again at -180.
            west_deg = column % COLUMNS * TILE_DEG - 180
            tile = Tile(south_deg=row * TILE_DEG - 90, west_deg=west_deg)
            for start, end in runs_of_true(touches):
                yield tile, line[start : end + 1]
