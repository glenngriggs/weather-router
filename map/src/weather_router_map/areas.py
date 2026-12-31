"""Where the coastline is kept in full detail."""

from collections.abc import Iterable

import shapely
from shapely.geometry.base import BaseGeometry

from weather_router_map.cells import Box, Cell, cut_into_cells
from weather_router_map.land_file import UNITS_PER_DEG

DETAILED_AREAS = {
    "Great Lakes and St Lawrence": Box(-93, 41, -70, 50),
    "US East Coast, Gulf, Bahamas and Caribbean": Box(-98, 24, -59, 46),
    "Caribbean, south of 24 N": Box(-89, 8, -59, 24),
    "Bermuda": Box(-66, 31, -64, 33),
    "US West Coast": Box(-126, 32, -116, 50),
    "Southeast Alaska": Box(-142, 54, -129, 61),
    "Alaska": Box(-180, 51, -142, 72),
    "Western Aleutians": Box(172, 51, 180, 54),
    "Hawaii": Box(-179, 18, -154, 29),
    "Guam and the Northern Marianas": Box(144, 13, 147, 21),
    "American Samoa": Box(-172, -15, -168, -11),
    "Canary Islands": Box(-19, 27, -13, 30),
    "Azores": Box(-32, 36, -24, 40),
    "English Channel to Lisbon": Box(-11, 38, 3, 52),
}

# How far up a river to follow the water, in whole cells from the last one with sea in it.
# Two reach the first dam on the Columbia and Hudson and the end of the tide on the others.
RIVER_REACH_CELLS = 2


def grow(cells: set[Cell], reach: int) -> set[Cell]:
    steps = range(-reach, reach + 1)
    return {cell.next_to(north, east) for cell in cells for north in steps for east in steps}


# Rough outlines, longitude and latitude in degrees. Every edge at sea runs through deep water.
CHART_AREAS: dict[str, list[tuple[float, float]]] = {
    "Great Lakes and St Lawrence": [(-93, 41), (-74, 41), (-74, 49.5), (-93, 49.5)],
    # South and west of the Bahamas banks and Cay Sal Bank.
    "East Coast and Gulf": [
        (-74, 45.6),
        (-66, 45.6),
        (-65, 40),
        (-73, 32),
        (-79.6, 28.5),
        (-79.6, 25),
        (-80.4, 24.4),
        (-82, 24.2),
        (-90, 25),
        (-96.9, 25.955),
        (-98.5, 25.955),
        (-98.5, 31),
        (-84, 32),
        (-79, 38),
        (-79, 41),
        (-74, 41),
    ],
    "Puerto Rico and the Virgin Islands": [(-68, 17.4), (-64.2, 17.4), (-64.2, 19), (-68, 19)],
    "West Coast": [(-130, 32.53), (-116, 32.53), (-116, 49.2), (-130, 49.2)],
    "South coast of Alaska": [
        (-180, 50),
        (-134, 50),
        (-134, 54.4),
        (-129.5, 54.7),
        (-129.5, 62),
        (-180, 62),
    ],
    "Hawaii": [(-179, 18), (-154, 18), (-154, 29), (-179, 29)],
}
# The Bahamas, Turks and Caicos, Cuba and the rest of the Caribbean.
BANKS_AREA: list[tuple[float, float]] = [
    (-89, 8),
    (-59, 8),
    (-59, 20),
    (-69, 23),
    (-76, 28.5),
    (-79.6, 28.5),
    (-79.6, 25),
    (-80.4, 24.4),
    (-82, 24.2),
    (-86, 22.5),
    (-86.6, 21.6),
    (-89, 21),
]


def outlines_in_cells(outlines: Iterable[list[tuple[float, float]]]) -> dict[Cell, BaseGeometry]:
    """Return the part of the outlines in each cell, in land file units."""
    shapes = [
        shapely.transform(shapely.Polygon(corners), lambda degrees: degrees * UNITS_PER_DEG)
        for corners in outlines
    ]
    cells = cut_into_cells([shapely.union_all(shapes)])
    return {cell: shapely.union_all(parts, grid_size=1) for cell, parts in cells.items()}
