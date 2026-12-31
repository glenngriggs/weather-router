# /// script
# requires-python = ">=3.12"
# dependencies = ["h5py", "numpy", "s3fs", "scipy", "weather-router-wind"]
#
# [tool.uv.sources]
# weather-router-wind = { path = "../../../weather", editable = true }
# ///
"""Fetches the past surface current for the races in tidal water since 2025.

Run it with: uv run --script boats/races/tools/fetch_race_current.py [EVENT ...]
The source is SSCOFS, the NOAA model of the Salish Sea and the Columbia River, in the open
bucket noaa-nos-ofs-pds. The bucket has it since the end of December 2024. The model has
triangles that are about 100 to 200 m wide between the San Juan Islands and wider offshore.
For older races, predict_race_tide.py works out the tidal part of the current.
"""

import sys
from collections.abc import Iterator
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from functools import cache, partial
from itertools import chain
from pathlib import Path

import h5py
import numpy as np
import s3fs
from fetch_race_wind import WEATHER, Race, races_of
from numpy.typing import NDArray
from scipy.spatial import cKDTree
from weather_router_wind.wind_file import Crop, CurrentForecast, LatLonGrid, encode_current_file

BUCKET = "noaa-nos-ofs-pds/sscofs/netcdf"
FIRST_YEAR = 2025
EVENTS = ("round-the-county", "swiftsure", "southern-straits", "van-isle-360")
PARALLEL_DOWNLOADS = 8
HOURS_PER_RUN = 6
FIRST_RUN_HOUR = 3

# The wind box reaches 0.7 degrees past the course. The current is only needed near it.
SMALLER_THAN_WIND_BOX_DEG = 0.5
STEP_NM = 0.15
# The long legs round Vancouver Island are in open water, and a fine grid would be huge there.
COARSE_STEP_NM = 0.3
LARGEST_FINE_HEIGHT_DEG = 1.0

NEAREST_TRIANGLES = 24
# The triangles are the same in every file.
MESH_HOUR = datetime(2025, 1, 1, tzinfo=UTC)

FloatArray = NDArray[np.float64]
IntArray = NDArray[np.int64]


@dataclass(frozen=True)
class Target:
    """The regular grid of one file, and the model triangle that holds each of its points."""

    lat_deg: FloatArray
    lon_deg: FloatArray
    triangle: IntArray
    """Row, column. -1 where no triangle holds the point, which is land."""


def main() -> None:
    events = sys.argv[1:] or list(EVENTS)
    races = chain.from_iterable(all_races(event) for event in events)
    for race in races:
        path = WEATHER / f"{race.name}.current"
        if race.first_hour.year < FIRST_YEAR:
            continue
        if path.exists():
            print(f"{race.name}: already there", flush=True)
            continue
        _fetch(race, path)


def all_races(event: str) -> Iterator[Race]:
    for wind_archive in ("HRRR", "ECMWF"):
        yield from races_of(event, wind_archive)


def _fetch(race: Race, path: Path) -> None:
    hours = (race.last_hour - race.first_hour) // timedelta(hours=1) + 1
    times = [race.first_hour + timedelta(hours=hour) for hour in range(hours)]
    target = target_grid(race)
    used = np.unique(target.triangle[target.triangle >= 0])
    with ProcessPoolExecutor(PARALLEL_DOWNLOADS) as pool:
        currents = list(pool.map(partial(_read_current, used), times))
    missing = [time for time, current in zip(times, currents, strict=True) if current is None]
    known = [index for index, current in enumerate(currents) if current is not None]
    if not known:
        raise ValueError(f"The archive has no current for {race.name}.")
    # A missing hour is filled from the hours around it.
    values = np.stack([current for current in currents if current is not None])
    position = np.interp(np.arange(hours), known, np.arange(len(known)))
    lower = np.floor(position).astype(int)
    upper = np.minimum(lower + 1, len(known) - 1)
    share = (position - lower)[:, np.newaxis, np.newaxis]
    filled = values[lower] * (1 - share) + values[upper] * share

    grid = np.full((2, hours, *target.triangle.shape), np.nan)
    water = target.triangle >= 0
    place = np.searchsorted(used, target.triangle[water])
    for axis in range(2):
        grid[axis][:, water] = filled[:, axis, place]
    path.write_bytes(encode_current_file(forecast(times, target, grid)))
    print(
        f"{race.name}: {hours} hours, grid {target.triangle.shape}, "
        f"{path.stat().st_size / 1e6:.1f} MB. Hours missing in the archive: "
        f"{', '.join(f'{time:%Y-%m-%d %H}' for time in missing) or 'none'}",
        flush=True,
    )


def forecast(
    times: list[datetime], target: Target, grid: FloatArray, model: str = "SSCOFS"
) -> CurrentForecast:
    seconds = [int(time.timestamp()) for time in times]
    lat_deg, lon_deg = target.lat_deg, target.lon_deg
    rows, columns = len(lat_deg), len(lon_deg)
    return CurrentForecast(
        model=model,
        source=f"https://noaa-nos-ofs-pds.s3.amazonaws.com/{BUCKET.partition('/')[2]}/",
        run_time_unix_s=seconds[0],
        model_last_time_unix_s=seconds[-1],
        valid_times_unix_s=seconds,
        grid=LatLonGrid(
            first_lat_deg=float(lat_deg[0]),
            lat_step_deg=float(lat_deg[1] - lat_deg[0]),
            first_lon_deg=float(lon_deg[0]),
            lon_step_deg=float(lon_deg[1] - lon_deg[0]),
            model_rows=rows,
            model_columns=columns,
            wraps=False,
        ),
        crop=Crop(0, 0, rows, columns),
        east_m_per_s=grid[0],
        north_m_per_s=grid[1],
    )


def target_grid(race: Race) -> Target:
    box = race.box
    height_deg = box.north_deg - box.south_deg - 2 * SMALLER_THAN_WIND_BOX_DEG
    step_deg = (STEP_NM if height_deg <= LARGEST_FINE_HEIGHT_DEG else COARSE_STEP_NM) / 60
    to_miles_east = np.cos(np.radians((box.south_deg + box.north_deg) / 2))
    lat_deg = np.arange(
        box.south_deg + SMALLER_THAN_WIND_BOX_DEG,
        box.north_deg - SMALLER_THAN_WIND_BOX_DEG,
        step_deg,
    )
    lon_margin_deg = SMALLER_THAN_WIND_BOX_DEG / to_miles_east
    lon_deg = np.arange(
        box.west_deg + lon_margin_deg, box.east_deg - lon_margin_deg, step_deg / to_miles_east
    )
    corners = read_corners(MESH_HOUR) * (to_miles_east, 1)
    lon_grid, lat_grid = np.meshgrid(lon_deg * to_miles_east, lat_deg)
    points = np.stack([lon_grid.ravel(), lat_grid.ravel()], axis=1)
    triangle = _find_triangles(corners, points).reshape(lat_grid.shape)
    return Target(lat_deg, lon_deg, triangle)


@cache
def read_corners(time: datetime) -> FloatArray:
    """Return triangle, corner, (longitude, latitude)."""
    with _files().open(file_name(time)) as file, h5py.File(file) as content:
        lon_deg = (content["lon"][:].astype(float) + 180) % 360 - 180
        nodes = np.stack([lon_deg, content["lat"][:].astype(float)], axis=1)
        corners: FloatArray = nodes[content["nv"][:].T - 1]
        return corners


def _find_triangles(corners: FloatArray, points: FloatArray) -> IntArray:
    """Return the triangle that holds each point, or -1."""
    _, nearest = cKDTree(corners.mean(axis=1)).query(points, k=NEAREST_TRIANGLES)
    found = np.full(len(points), -1)
    for candidates in nearest.T:
        a, b, c = np.moveaxis(corners[candidates], 1, 0)
        sides = np.stack([_side(a, b, points), _side(b, c, points), _side(c, a, points)])
        inside = (sides >= 0).all(axis=0) | (sides <= 0).all(axis=0)
        found = np.where((found < 0) & inside, candidates, found)
    return found


def _side(start: FloatArray, end: FloatArray, point: FloatArray) -> FloatArray:
    """Return a value above 0 if the point is left of the way from start to end."""
    way, to_point = end - start, point - start
    side: FloatArray = way[:, 0] * to_point[:, 1] - way[:, 1] * to_point[:, 0]
    return side


def _read_current(triangles: IntArray, time: datetime) -> FloatArray | None:
    """Return (east, north), triangle in m/s, or nothing if the archive has no such hour."""
    first, last = int(triangles[0]), int(triangles[-1])
    try:
        with _files().open(file_name(time)) as file, h5py.File(file) as content:
            stamp = b"".join(content["Times"][0]).decode()[:13]
            if stamp != f"{time:%Y-%m-%dT%H}":
                raise ValueError(f"Expected the current at {time}, but got {stamp}.")
            # Layer 0 is the one at the surface. East and north are true directions.
            surface = [content[name][0, 0, first : last + 1] for name in ("u", "v")]
    except FileNotFoundError:
        return None
    current: FloatArray = np.stack(surface).astype(float)[:, triangles - first]
    return current


def _files() -> s3fs.S3FileSystem:
    return s3fs.S3FileSystem(
        anon=True,
        default_block_size=2**18,
        default_cache_type="blockcache",
        config_kwargs={"user_agent": "weather-router/0.1"},
    )


def file_name(time: datetime) -> str:
    """Every run ends at 3, 9, 15 or 21 UTC and has the 6 hours before that."""
    hours_to_run = (FIRST_RUN_HOUR - time.hour) % HOURS_PER_RUN
    run = time + timedelta(hours=hours_to_run)
    return (
        f"{BUCKET}/{run:%Y/%m/%d}/sscofs.t{run:%H}z.{run:%Y%m%d}.fields"
        f".n{HOURS_PER_RUN - hours_to_run:03d}.nc"
    )


if __name__ == "__main__":
    main()
