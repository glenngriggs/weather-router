"""Builds the files of shallow banks in the Bahamas and the Caribbean from the GEBCO grid.

GEBCO is often deeper than the truth on these banks. So the files hold what
it shows as shallower than 10 meters, far more than any boat here draws. Shoals and cays that are
smaller than its squares of 450 meters can be missing. They are only good for a warning.
"""

from pathlib import Path
from typing import Any

import numpy as np
import numpy.typing as npt
import shapely
from shapely.geometry.base import BaseGeometry

from weather_router_map.areas import BANKS_AREA, outlines_in_cells
from weather_router_map.cells import Box, Cell
from weather_router_map.downloads import Source
from weather_router_map.land import write_land_files
from weather_router_map.land_file import UNITS_PER_DEG
from weather_router_map.runs import runs_of_true
from weather_router_map.shore import shore_of_cell
from weather_router_map.tiles import TILE_DEG

SHALLOW_M = 10
PER_DEG = 240  # GEBCO has a height every 15 seconds.
GRID_AREA = Box(-90, 5, -55, 30)

type Heights = npt.NDArray[np.signedinteger[Any]]


def _index(from_deg: int, to_deg: int, first_deg: int) -> str:
    return f"[{(from_deg - first_deg) * PER_DEG}:1:{(to_deg - first_deg) * PER_DEG - 1}]"


GEBCO = Source(
    "gebco-2026",
    "https://dap.ceda.ac.uk/thredds/dodsC/bodc/gebco/global/gebco_2026/ice_surface_elevation/"
    "netcdf/GEBCO_2026.nc.dods?elevation.elevation"
    + _index(GRID_AREA.south_deg, GRID_AREA.north_deg, -90)
    + _index(GRID_AREA.west_deg, GRID_AREA.east_deg, -180),
    file_name="caribbean.dods",
)


def write_banks_files(grid_file: Path, folder: Path) -> None:
    is_shallow = keep_corners_clear(read_heights(grid_file) > -SHALLOW_M)
    shores = {}
    for cell, area in outlines_in_cells([BANKS_AREA]).items():
        banks = shapely.intersection(shallow_in_cell(is_shallow, cell), area, grid_size=1)
        shore = shore_of_cell(cell, banks)
        if shore.has_land:
            shores[cell] = shore
    write_land_files(shores, folder)


def read_heights(grid_file: Path) -> Heights:
    """Read a reply of the OPeNDAP server: a text header, the length twice, then the numbers."""
    content = grid_file.read_bytes()
    start = content.index(b"\nData:\n") + len(b"\nData:\n") + 8
    rows = (GRID_AREA.north_deg - GRID_AREA.south_deg) * PER_DEG
    columns = (GRID_AREA.east_deg - GRID_AREA.west_deg) * PER_DEG
    # The server sends each short number in 4 bytes.
    heights = np.frombuffer(content, dtype=">i4", offset=start, count=rows * columns)
    return heights.reshape(rows, columns)


def keep_corners_clear(is_shallow: npt.NDArray[np.bool_]) -> npt.NDArray[np.bool_]:
    """No outline may touch the corner of a tile, so the four squares around it become equal."""
    clear = is_shallow.copy()
    step = TILE_DEG * PER_DEG
    for row in range(step, clear.shape[0], step):
        for column in range(step, clear.shape[1], step):
            around = clear[row - 1 : row + 1, column - 1 : column + 1]
            around[:] = around.any()
    return clear


def shallow_in_cell(is_shallow: npt.NDArray[np.bool_], cell: Cell) -> BaseGeometry:
    first_row = (cell.south_deg - GRID_AREA.south_deg) * PER_DEG
    first_column = (cell.west_deg - GRID_AREA.west_deg) * PER_DEG
    west, south, _, _ = Box.of_cell(cell).units
    # Whole units, the same in the next cell.
    edges = np.rint(np.arange(PER_DEG + 1) * UNITS_PER_DEG / PER_DEG)
    boxes = [
        shapely.box(
            west + edges[start], south + edges[row], west + edges[end], south + edges[row + 1]
        )
        for row in range(PER_DEG)
        for start, end in runs_of_true(
            is_shallow[first_row + row, first_column : first_column + PER_DEG]
        )
    ]
    return shapely.union_all(boxes, grid_size=1)
