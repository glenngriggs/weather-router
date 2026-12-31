"""How far the water reaches from a place, from the coastlines of the web map."""

import itertools
import math
from dataclasses import dataclass

import numpy as np
from ndbc_stations import LAND_TILE_DEG, read_coast
from numpy.typing import NDArray

FloatArray = NDArray[np.float64]

CELL_NM = 0.25
# Far from the place, a bigger step saves half the time and only misses very small islands.
FAR_NM = 10.0
FAR_STEP_NM = 0.5
# Longer fetches change nothing within a day in the winds of these races.
LONGEST_FETCH_NM = 200.0
DIRECTIONS = 36
METERS_PER_NM = 1852.0


@dataclass(frozen=True)
class WaterMap:
    """Small cells of water and land. Rows go north from the south edge."""

    south_deg: float
    west_deg: float
    lat_step_deg: float
    lon_step_deg: float
    is_water: NDArray[np.bool_]

    def at(self, lat_deg: FloatArray, lon_deg: FloatArray) -> NDArray[np.bool_]:
        row = ((lat_deg - self.south_deg) / self.lat_step_deg).astype(int)
        column = ((lon_deg - self.west_deg) / self.lon_step_deg).astype(int)
        found: NDArray[np.bool_] = self.is_water[row, column]
        return found


def make_water_map(lat_deg: FloatArray, lon_deg: FloatArray) -> WaterMap:
    """Return the water around some places, as far as a fetch can reach."""
    reach_deg = LONGEST_FETCH_NM / 60 + 0.1
    south, north = lat_deg.min() - reach_deg, lat_deg.max() + reach_deg
    # A mile spans the most degrees of longitude at the place that is farthest north.
    lon_reach_deg = reach_deg / math.cos(math.radians(lat_deg.max()))
    west, east = lon_deg.min() - lon_reach_deg, lon_deg.max() + lon_reach_deg
    lat_step = CELL_NM / 60
    lon_step = lat_step / math.cos(math.radians(lat_deg.mean()))
    lat = np.arange(south + lat_step / 2, north, lat_step)
    lon = np.arange(west + lon_step / 2, east, lon_step)
    is_water = np.ones((len(lat), len(lon)), dtype=bool)
    tile_rows = np.floor(lat / LAND_TILE_DEG).astype(int)
    tile_columns = np.floor(lon / LAND_TILE_DEG).astype(int)
    for row, column in itertools.product(np.unique(tile_rows), np.unique(tile_columns)):
        here = np.ix_(tile_rows == row, tile_columns == column)
        corner = (int(row) * LAND_TILE_DEG, int(column) * LAND_TILE_DEG)
        is_water[here] = ~_land_in_tile(
            corner, lat[tile_rows == row], lon[tile_columns == column], lon_step
        )
    return WaterMap(float(south), float(west), lat_step, lon_step, is_water)


def _land_in_tile(
    corner: tuple[int, int], lat: FloatArray, lon: FloatArray, lon_step: float
) -> NDArray[np.bool_]:
    """Return row, column. Every coast on the way from the known corner changes the side."""
    south, west = corner
    pieces, corner_is_land = read_coast(south, west)
    lon_1, lat_1, lon_2, lat_2 = pieces.T
    # First up the west edge of the tile, then along each row.
    crosses_edge = (lon_1 < west) != (lon_2 < west)
    share = (west - lon_1[crosses_edge]) / (lon_2 - lon_1)[crosses_edge]
    edge_lat = lat_1[crosses_edge] + share * (lat_2 - lat_1)[crosses_edge]
    edge_lat = np.sort(edge_lat[edge_lat > south])
    turns = np.zeros((len(lat), len(lon) + 1), dtype=np.int32)
    turns[:, 0] = np.searchsorted(edge_lat, lat) + int(corner_is_land)

    first_row = np.searchsorted(lat, np.minimum(lat_1, lat_2))
    rows_crossed = np.searchsorted(lat, np.maximum(lat_1, lat_2)) - first_row
    piece = np.repeat(np.arange(len(pieces)), rows_crossed)
    start = np.repeat(np.cumsum(rows_crossed) - rows_crossed, rows_crossed)
    row = first_row[piece] + np.arange(len(piece)) - start
    share = (lat[row] - lat_1[piece]) / (lat_2 - lat_1)[piece]
    crossing_lon = lon_1[piece] + share * (lon_2 - lon_1)[piece]
    inside = crossing_lon > west
    column = np.ceil((crossing_lon[inside] - lon[0]) / lon_step).astype(int)
    np.add.at(turns, (row[inside], np.clip(column, 0, len(lon))), 1)
    land: NDArray[np.bool_] = turns.cumsum(axis=1)[:, :-1] % 2 == 1
    return land


def fetches_m(water: WaterMap, lat_deg: FloatArray, lon_deg: FloatArray) -> FloatArray:
    """Return place, direction: the straight way over water, clockwise from north."""
    near = np.arange(CELL_NM, FAR_NM, CELL_NM)
    away_nm = np.concatenate([near, np.arange(FAR_NM, LONGEST_FETCH_NM, FAR_STEP_NM)])
    lon_per_nm = 1 / (60 * np.cos(np.radians(lat_deg)))
    fetch_nm = np.full((len(lat_deg), DIRECTIONS), LONGEST_FETCH_NM)
    for direction in range(DIRECTIONS):
        angle = 2 * math.pi * direction / DIRECTIONS
        going = np.arange(len(lat_deg))
        for distance in away_nm:
            is_water = water.at(
                lat_deg[going] + distance * math.cos(angle) / 60,
                lon_deg[going] + distance * math.sin(angle) * lon_per_nm[going],
            )
            fetch_nm[going[~is_water], direction] = distance
            going = going[is_water]
            if not len(going):
                break
    fetch_m: FloatArray = fetch_nm * METERS_PER_NM
    return fetch_m
