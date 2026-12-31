"""Corrects steady habits of a model in a wind file, such as a wind that is turned too far.

The numbers were learned from past HRRR wind at buoys and shore stations and are kept in
corrections/hrrr.json, with their scores. Where nothing was kept the wind stays as it was.
"""

import gzip
import json
import struct
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray

from weather_router_wind.measured import node_places
from weather_router_wind.wind_file import (
    FORMAT_VERSION,
    MAGIC,
    MISSING_INTEGER,
    Crop,
    LambertGrid,
    unpack,
)

CORRECTIONS = Path(__file__).resolve().parents[2] / "corrections"
HOUR_S = 3600


@dataclass(frozen=True)
class Region:
    name: str
    south: float
    west: float
    north: float
    east: float


@dataclass(frozen=True)
class Correction:
    region: str
    version: str
    first_hour_ahead: int
    last_hour_ahead: int
    speed_factor: float
    turn_deg: float
    """Added to the direction the wind comes from, so more than 0 turns it clockwise."""


@dataclass(frozen=True)
class Corrections:
    model: str
    versions: list[tuple[int, str]]
    """The first run of each version in unix seconds, oldest first, and its name."""
    regions: list[Region]
    """A place belongs to the first region that holds it."""
    corrections: list[Correction]


def read_corrections(path: Path) -> Corrections:
    content = json.loads(path.read_text())
    return Corrections(
        model=content["model"],
        versions=[
            (int(datetime.fromisoformat(version["first_run"]).timestamp()), version["name"])
            for version in content["versions"]
        ],
        regions=[Region(**region) for region in content["regions"]],
        corrections=[
            Correction(**{name: value for name, value in entry.items() if name != "scores"})
            for entry in content["corrections"]
        ],
    )


def correct_wind_file(content: bytes, corrections: Corrections, is_past: bool) -> bytes:
    """Return the same wind file with the habits taken out, or unchanged if it has none.

    In a file of past wind every hour is hour 0 of its own run. Otherwise the whole file is one
    run. Gusts stay as they are, because no station was compared with them.
    """
    header, values = _decode(content)
    if header["model"] != corrections.model:
        raise ValueError(
            f"This wind is from {header['model']}, but the corrections are for {corrections.model}."
        )
    regions = _region_of_nodes(header["grid"], corrections.regions)
    corrected = values.copy()
    for index, valid_time in enumerate(header["valid_times_unix_s"]):
        run_time = valid_time if is_past else header["run_time_unix_s"]
        hours_ahead = (valid_time - run_time) / HOUR_S
        version = _version_of(run_time, corrections)
        for correction in corrections.corrections:
            is_for_hour = (
                correction.version == version
                and correction.first_hour_ahead <= hours_ahead <= correction.last_hour_ahead
            )
            if is_for_hour:
                here = regions == correction.region
                corrected[:2, index, here] = _apply(values[:2, index, here], correction)
    if np.array_equal(corrected, values):
        return content
    # Under another name the file is refused here, so no wind is ever turned twice.
    header["model"] = f"{header['model']}, corrected"
    packed = json.dumps(header).encode()
    unpacked = struct.pack("<I", len(packed)) + packed + corrected.astype("<i2").tobytes()
    return MAGIC + bytes([FORMAT_VERSION]) + gzip.compress(unpacked, mtime=0)


def _apply(wind: NDArray[np.int16], correction: Correction) -> NDArray[np.int16]:
    """Turn and scale u and v. Turning works the same along the grid as along true north."""
    u, v = wind.astype(float)
    turn = np.radians(correction.turn_deg)
    turned = np.stack([u * np.cos(turn) + v * np.sin(turn), v * np.cos(turn) - u * np.sin(turn)])
    corrected: NDArray[np.int16] = np.rint(turned * correction.speed_factor).astype(np.int16)
    corrected[wind == MISSING_INTEGER] = MISSING_INTEGER
    return corrected


def _version_of(run_time_unix_s: int, corrections: Corrections) -> str | None:
    started = [name for first_run, name in corrections.versions if first_run <= run_time_unix_s]
    return started[-1] if started else None


def _region_of_nodes(grid: dict[str, Any], regions: list[Region]) -> NDArray[np.str_]:
    """Return the name of the region of each node, row by column, and nothing outside of all."""
    if grid["kind"] != "lambert":
        raise ValueError(f"HRRR comes on a lambert grid, but this file has a {grid['kind']} grid.")
    fields = {name: value for name, value in grid.items() if name not in ("kind", "crop")}
    crop = Crop(**grid["crop"])
    nodes = node_places(LambertGrid(**fields), crop)
    is_inside = [
        (region.south <= nodes.lat_deg)
        & (nodes.lat_deg <= region.north)
        & (region.west <= nodes.lon_deg)
        & (nodes.lon_deg <= region.east)
        for region in regions
    ]
    names = np.select(is_inside, [np.array(region.name) for region in regions], default="")
    return names.reshape(crop.rows, crop.columns)


def _decode(content: bytes) -> tuple[dict[str, Any], NDArray[np.int16]]:
    """Return the header and the stored integers, variable, time, row, column."""
    header, integers = unpack(content)
    if [variable["name"] for variable in header["variables"][:2]] != ["wind_u", "wind_v"]:
        raise ValueError("This file has no wind.")
    crop = header["grid"]["crop"]
    shape = (
        len(header["variables"]),
        len(header["valid_times_unix_s"]),
        crop["rows"],
        crop["columns"],
    )
    return header, np.frombuffer(integers, dtype="<i2").reshape(shape)
