"""Reads finished land files back and asks them simple questions.

This works from the written files alone, so it also checks the steps that made them.
"""

import heapq
import json
import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import numpy.typing as npt
import shapely
from shapely import Point, STRtree

from weather_router_map.land_file import UNITS_PER_DEG, decode_land_file
from weather_router_map.tiles import COLUMNS, TILE_DEG

# How much water to keep on both sides, in units of about 1 meter. Wide ways are tried first,
# because a search that enters every creek takes minutes. The locks at Sault Ste Marie need 10.
CLEARANCES_UNITS = (1000, 300, 100, 30, 10)
COURSES = 16
# Prefer open water over the shortest way, or the search feels its way along every beach.
OPEN_WATER_BONUS = 3


@dataclass(frozen=True)
class Place:
    """Degrees north and east."""

    name: str
    lat_deg: float
    lon_deg: float

    @property
    def units(self) -> tuple[float, float]:
        return self.lon_deg * UNITS_PER_DEG, self.lat_deg * UNITS_PER_DEG


@dataclass(frozen=True)
class CoastPieces:
    """The pieces of coast between two points, one row per piece."""

    starts: npt.NDArray[np.int64]
    ends: npt.NDArray[np.int64]


@dataclass(frozen=True)
class OpenTile:
    west: int
    south: int
    corner_is_land: bool
    coast: CoastPieces


class Coast:
    def __init__(self, land_folder: Path) -> None:
        self._folder = land_folder
        self._names = set(json.loads((land_folder / "tiles.json").read_text()))
        self._tiles: dict[str, OpenTile] = {}

    def is_land(self, place: Place) -> bool:
        """Count the coastlines from the south west corner of the tile, as the engine does.

        First north along the west edge of the tile, then east to the place. Coastlines often
        have a point exactly on the edge of a tile. The walk is a hair inside the tile, so a
        point on the edge counts as west of it, and a coast along the edge is not crossed.
        """
        # 180 degrees east is the west edge of the tile at -180.
        lon_deg = (place.lon_deg + 180) % 360 - 180
        tile = self._tile(_tile_edge(place.lat_deg), _tile_edge(lon_deg))
        if tile is None:
            return False
        lon, lat = lon_deg * UNITS_PER_DEG, place.lat_deg * UNITS_PER_DEG
        going_north = _crossings(tile.coast, along=1, fixed=tile.west, start=tile.south, end=lat)
        going_east = _crossings(tile.coast, along=0, fixed=lat, start=tile.west, end=lon)
        return tile.corner_is_land != ((going_north + going_east) % 2 == 1)

    def is_crossed(self, start: Place, finish: Place) -> bool:
        """Whether a straight line between two places meets a coast."""
        coast = STRtree(self._pieces_around(start, finish, margin_deg=0.01))
        line = shapely.LineString([start.units, finish.units])
        return len(coast.query(line, predicate="intersects")) > 0

    def widest_way(self, start: Place, finish: Place, margin_deg: float) -> int | None:
        """Return the most clearance to land, of the ones we try, that a way over water has."""
        coast = STRtree(self._pieces_around(start, finish, margin_deg))
        # Start at the narrow end. If the way out is too narrow, that is soon clear.
        inner, outer = sorted(
            (start.units, finish.units), key=lambda point: _clearance(coast, point)
        )
        for clearance in CLEARANCES_UNITS:
            if clearance <= _clearance(coast, inner) and _has_way(coast, inner, outer, clearance):
                return clearance
        return None

    def _pieces_around(
        self, start: Place, finish: Place, margin_deg: float
    ) -> npt.NDArray[np.object_]:
        """Pieces of coast around both places, with the edge of the area as a wall."""
        lats = sorted((start.lat_deg, finish.lat_deg))
        lons = sorted((start.lon_deg, finish.lon_deg))
        south, north = lats[0] - margin_deg, lats[1] + margin_deg
        west, east = lons[0] - margin_deg, lons[1] + margin_deg
        corners = np.array([[west, south], [east, south], [east, north], [west, north]])
        wall = np.rint(corners * UNITS_PER_DEG).astype(np.int64)
        starts, ends = [wall], [np.roll(wall, -1, axis=0)]
        for south_deg in range(_tile_edge(south), math.ceil(north), TILE_DEG):
            for west_deg in range(_tile_edge(west), math.ceil(east), TILE_DEG):
                tile = self._tile(south_deg, west_deg)
                if tile is not None:
                    starts.append(tile.coast.starts)
                    ends.append(tile.coast.ends)
        pieces = np.stack((np.concatenate(starts), np.concatenate(ends)), axis=1)
        return np.asarray(shapely.linestrings(pieces))

    def _tile(self, south_deg: int, west_deg: int) -> OpenTile | None:
        """A tile that is not in the list is all water."""
        column = (west_deg + 180) // TILE_DEG % COLUMNS
        name = f"{south_deg}_{column * TILE_DEG - 180}"
        if name not in self._names:
            return None
        if name not in self._tiles:
            file = decode_land_file((self._folder / f"{name}.bin").read_bytes())
            none = np.empty((0, 2), dtype=np.int64)
            self._tiles[name] = OpenTile(
                west=file.west_deg * UNITS_PER_DEG,
                south=file.south_deg * UNITS_PER_DEG,
                corner_is_land=file.corner_is_land,
                coast=CoastPieces(
                    starts=np.concatenate([none, *(line[:-1] for line in file.lines)]),
                    ends=np.concatenate([none, *(line[1:] for line in file.lines)]),
                ),
            )
        return self._tiles[name]


def _has_way(
    coast: STRtree, start: tuple[float, float], finish: tuple[float, float], smallest: float
) -> bool:
    """Look for a way that keeps the smallest clearance or more from every coastline.

    A circle that reaches to the nearest coast holds no land, so any move inside it is safe.
    """
    waiting = [(0.0, start)]
    seen: set[tuple[int, int, int]] = set()
    while waiting:
        _, here = heapq.heappop(waiting)
        clearance = _clearance(coast, here)
        if clearance < smallest:
            continue
        if math.dist(here, finish) < clearance:
            return True
        size = math.floor(math.log2(clearance)) - 1
        key = (size, int(here[0] // 2**size), int(here[1] // 2**size))
        if key in seen:
            continue
        seen.add(key)
        for course in range(COURSES):
            angle = 2 * math.pi * course / COURSES
            reach = 0.95 * clearance
            ahead = (here[0] + reach * math.cos(angle), here[1] + reach * math.sin(angle))
            priority = math.dist(ahead, finish) - OPEN_WATER_BONUS * clearance
            heapq.heappush(waiting, (priority, ahead))
    return False


def _clearance(coast: STRtree, point: tuple[float, float]) -> float:
    _, distances = coast.query_nearest(Point(point), return_distance=True, all_matches=False)
    return float(distances[0])


def _tile_edge(deg: float) -> int:
    return math.floor(deg / TILE_DEG) * TILE_DEG


def _crossings(coast: CoastPieces, along: int, fixed: float, start: float, end: float) -> int:
    """How often a straight walk along one axis crosses a coastline."""
    across = 1 - along
    is_crossed = (coast.starts[:, across] > fixed) != (coast.ends[:, across] > fixed)
    here, there = coast.starts[is_crossed], coast.ends[is_crossed]
    part = (fixed - here[:, across]) / (there[:, across] - here[:, across])
    position = here[:, along] + part * (there[:, along] - here[:, along])
    return int(np.count_nonzero((position > start) & (position <= end)))
