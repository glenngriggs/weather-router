"""Stations with past wind at NDBC: where they are, which ones can be used, and what they read.

Which stations are used was decided before the wind of any of them was compared with a model:
- NDBC lists the height of the wind sensor. Without it a speed cannot be brought to 10 m.
- The ground is at most 15 m above the water. A sensor on a hill feels a faster wind.
- At least 12 of 36 directions have 3 miles of open water that begins within 0.3 miles of the
  station. This drops harbors, narrow bays and stations inland.
- For one race, a station whose reading is the same as an hour before in more than half of the
  hours is dropped, because its sensor is stuck.
"""

import gzip
import math
import re
import time
import urllib.request
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import cache, lru_cache
from pathlib import Path

import numpy as np
from numpy.typing import NDArray
from weather_router_map.land_file import decode_land_file  # type: ignore[import-untyped]

FloatArray = NDArray[np.float64]

REPOSITORY = Path(__file__).resolve().parents[3]
LAND = REPOSITORY / "web/public/map/land"
DOWNLOADS = REPOSITORY / "boats/races/weather/ndbc"

NDBC = "https://www.ndbc.noaa.gov/data"
USER_AGENT = "weather-router/0.1"
TIMEOUT_S = 60
PAUSE_S = 3.0
MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
# NDBC names the file of a month with one character, so October is a.
MONTH_CHARACTERS = "123456789abc"
# Files of a whole year exist up to this year. The months after it have their own files.
LAST_WHOLE_YEAR = 2025

LARGEST_GROUND_HEIGHT_M = 15.0
# Sensors lower than this stand in the spray or are typing errors in the list.
SMALLEST_SENSOR_HEIGHT_M = 1.0
DIRECTIONS = 36
SMALLEST_OPEN_DIRECTIONS = 12
OPEN_WATER_NM = 3.0
SHORE_NM = 0.3
LAND_TILE_DEG = 5

# The usual power law over open water (Hsu, Meindl and Gilhousen, 1994).
WIND_POWER = 0.11
MODEL_HEIGHT_M = 10.0
LONGEST_READING_AGE_S = 900
HOUR_S = 3600
# Buoys report waves once an hour, some time after the hour.
LONGEST_WAVE_AGE_S = 1800
# A file of one year takes about 2 MB.
FILES_IN_MEMORY = 100
# The columns that are kept, and the number that means missing in each: wind direction and
# speed, then wave height, peak period and direction.
FILE_COLUMNS = {5: 999.0, 6: 99.0, 8: 99.0, 9: 99.0, 11: 999.0}
# Its place in a reading, after the time and the wind.
HEIGHT_COLUMN = 3
LARGEST_STUCK_SHARE = 0.5

# NDBC gives ground heights above the sea. These are the usual levels of the lakes in meters,
# each with its south, west, north and east edge. The first box that holds a station counts.
LAKES = (
    (183.0, 46.45, -92.5, 49.1, -84.3),
    (74.0, 43.1, -79.95, 44.4, -75.9),
    (174.0, 41.3, -83.6, 42.95, -78.8),
    (175.0, 42.25, -83.3, 42.9, -82.4),
    (176.0, 41.5, -88.2, 46.5, -79.6),
)


@dataclass(frozen=True)
class Station:
    name: str
    lat_deg: float
    lon_deg: float
    sensor_height_m: float | None
    ground_height_m: float | None
    """Above the water next to it. Nothing if NDBC does not say."""


def reason_to_leave_out(station: Station) -> str | None:
    if station.sensor_height_m is None or station.sensor_height_m < SMALLEST_SENSOR_HEIGHT_M:
        return "no sensor height"
    if station.ground_height_m is not None and station.ground_height_m > LARGEST_GROUND_HEIGHT_M:
        return "on a hill"
    if _open_directions(station) < SMALLEST_OPEN_DIRECTIONS:
        return "sheltered"
    return None


@cache
def read_stations() -> list[Station]:
    heights: dict[str, tuple[float | None, float | None]] = {}
    # The last two lists are the ones of NDBC's own stations, so they win.
    for name in ("non_ndbc_heights", "buoyht", "cmanht"):
        for line in _download(f"stations/{name}.txt").decode("latin-1").splitlines():
            parts = line.split()
            # The station, the height of the ground, of the thermometer and of the wind sensor.
            if len(parts) > 3 and (parts[1] == "NA" or _number(parts[1]) is not None):
                heights[parts[0].lower()] = (_number(parts[1]), _number(parts[3]))
    stations = []
    for line in _download("stations/station_table.txt").decode("latin-1").splitlines():
        parts = line.split("|")
        found = re.match(r"([\d.]+) ([NS]) ([\d.]+) ([EW])", parts[6]) if len(parts) > 6 else None
        if not found:
            continue
        lat_deg = float(found[1]) * (1 if found[2] == "N" else -1)
        lon_deg = float(found[3]) * (1 if found[4] == "E" else -1)
        name = parts[0].lower()
        ground_m, sensor_m = heights.get(name, (None, None))
        if ground_m is not None:
            # Lake buoys are listed at 0 or at the level of the lake.
            ground_m = max(0.0, ground_m - _water_level_m(lat_deg, lon_deg))
        stations.append(Station(name, lat_deg, lon_deg, sensor_m, ground_m))
    return stations


def find_file(station: Station, when: datetime) -> str | None:
    """Return the file with this moment, from NDBC's own list, so no request is wasted."""
    if when.year <= LAST_WHOLE_YEAR:
        folder = "historical/stdmet"
        names = [f"{station.name}h{when.year}.txt.gz"]
    else:
        folder = f"stdmet/{MONTHS[when.month - 1]}"
        # The newest month has a shorter name until NDBC has checked it.
        character = MONTH_CHARACTERS[when.month - 1]
        names = [f"{station.name}{character}{when.year}.txt.gz", f"{station.name}.txt"]
    return next((f"{folder}/{name}" for name in names if name in _file_names(folder)), None)


def read_wind(station: Station, times_unix_s: list[int]) -> FloatArray:
    """Return (east, north), time in m/s at 10 m, with NaN for hours without a reading."""
    if station.sensor_height_m is None:
        raise ValueError(f"Nobody knows how high the wind sensor of {station.name} is.")
    readings = _readings_of(station, times_unix_s)
    # A calm has no direction, and does not need one.
    is_calm = readings[:, 2] == 0
    readings[is_calm, 1] = 0
    readings = readings[~np.isnan(readings[:, 1:3]).any(axis=1)]
    wind = np.full((2, len(times_unix_s)), np.nan)
    if not len(readings):
        return wind
    nearest, is_near = _nearest(readings, times_unix_s, LONGEST_READING_AGE_S)
    from_deg, speed = readings[nearest, 1:3].T
    if _is_stuck(from_deg[is_near], speed[is_near]):
        return wind
    speed = speed * (MODEL_HEIGHT_M / station.sensor_height_m) ** WIND_POWER
    from_rad = np.radians(from_deg)
    wind[:, is_near] = np.stack([-speed * np.sin(from_rad), -speed * np.cos(from_rad)])[:, is_near]
    return wind


def _is_stuck(from_deg: FloatArray, speed: FloatArray) -> bool:
    if len(speed) < 2:
        return False
    is_same = (np.diff(from_deg) == 0) & (np.diff(speed) == 0)
    return bool(is_same.mean() > LARGEST_STUCK_SHARE)


def read_waves(station: Station, times_unix_s: list[int]) -> FloatArray:
    """Return time, (height in m, peak period in s, direction the waves come from).

    NaN marks an hour without a reading. Hours of small waves often have no period.
    """
    readings = _readings_of(station, times_unix_s)
    readings = readings[~np.isnan(readings[:, HEIGHT_COLUMN])]
    waves = np.full((len(times_unix_s), 3), np.nan)
    if len(readings):
        nearest, is_near = _nearest(readings, times_unix_s, LONGEST_WAVE_AGE_S)
        waves[is_near] = readings[nearest][is_near, HEIGHT_COLUMN:]
    return waves


def _readings_of(station: Station, times_unix_s: list[int]) -> FloatArray:
    moments = (datetime.fromtimestamp(time_s, UTC) for time_s in times_unix_s)
    paths = dict.fromkeys(find_file(station, moment) for moment in moments)
    nothing = np.zeros((0, HEIGHT_COLUMN + 3))
    return np.concatenate([nothing, *(_read_file(path) for path in paths if path)])


def _nearest(
    readings: FloatArray, times_unix_s: list[int], longest_age_s: int
) -> tuple[NDArray[np.int64], NDArray[np.bool_]]:
    """Return the nearest reading for each time, and whether it is near enough."""
    apart_s = np.abs(readings[:, 0] - np.array(times_unix_s)[:, np.newaxis])
    return apart_s.argmin(axis=1), apart_s.min(axis=1) <= longest_age_s


@lru_cache(maxsize=FILES_IN_MEMORY)
def _read_file(path: str) -> FloatArray:
    """Return reading, (time, wind direction and speed, wave height, period and direction)."""
    content = _download(path)
    # Some files are named .gz and are plain text.
    text = gzip.decompress(content) if content.startswith(b"\x1f\x8b") else content
    readings = []
    for line in text.decode("latin-1").splitlines():
        parts = line.split()
        if len(parts) <= max(FILE_COLUMNS) or not parts[0].isdigit():
            continue
        year, month, day, hour, minute = (int(part) for part in parts[:5])
        moment = datetime(year, month, day, hour, minute, tzinfo=UTC)
        values = (
            float(parts[column]) if float(parts[column]) < missing else np.nan
            for column, missing in FILE_COLUMNS.items()
        )
        readings.append((moment.timestamp(), *values))
    return np.array(readings, dtype=float).reshape(-1, 1 + len(FILE_COLUMNS))


@cache
def _file_names(folder: str) -> frozenset[str]:
    page = _download(f"{folder}/").decode("latin-1")
    return frozenset(re.findall(r'href="([^"/?]+\.txt(?:\.gz)?)"', page))


def _download(path: str) -> bytes:
    """Return a file of NDBC. One request at a time, and each file only once."""
    folder = DOWNLOADS / path.strip("/").replace("/", "_")
    saved = folder / "content"
    if saved.exists():
        return saved.read_bytes()
    request = urllib.request.Request(f"{NDBC}/{path}", headers={"User-Agent": USER_AGENT})
    # An error stops the whole run, so a refusal is never answered with more requests.
    with urllib.request.urlopen(request, timeout=TIMEOUT_S) as response:
        content: bytes = response.read()
    folder.mkdir(parents=True, exist_ok=True)
    saved.write_bytes(content)
    print(f"  got {path}, {len(content) / 1e3:.0f} kB", flush=True)
    time.sleep(PAUSE_S)
    return content


def _number(text: str) -> float | None:
    try:
        return float(text)
    except ValueError:
        return None


def _water_level_m(lat_deg: float, lon_deg: float) -> float:
    for level_m, south, west, north, east in LAKES:
        if south <= lat_deg <= north and west <= lon_deg <= east:
            return level_m
    return 0.0


def _open_directions(station: Station) -> int:
    """Count the directions with open water that begins close to the station."""
    segments = _coast_near(station.lat_deg, station.lon_deg, SHORE_NM + OPEN_WATER_NM)
    to_miles_east = 60 * math.cos(math.radians(station.lat_deg))
    x = (segments[:, 0::2] - station.lon_deg) * to_miles_east
    y = (segments[:, 1::2] - station.lat_deg) * 60
    is_open = 0
    for index in range(DIRECTIONS):
        angle = 2 * math.pi * index / DIRECTIONS
        away = _miles_to_coasts(x, y, math.sin(angle), math.cos(angle))
        blocked = ((away > SHORE_NM) & (away < SHORE_NM + OPEN_WATER_NM)).any()
        lat_deg = station.lat_deg + SHORE_NM * math.cos(angle) / 60
        lon_deg = station.lon_deg + SHORE_NM * math.sin(angle) / to_miles_east
        is_open += not blocked and not _is_land(lat_deg, lon_deg)
    return is_open


def _miles_to_coasts(x: FloatArray, y: FloatArray, east: float, north: float) -> FloatArray:
    """Return how far away a straight way from the station meets each piece of coast."""
    way_x, way_y = x[:, 1] - x[:, 0], y[:, 1] - y[:, 0]
    cross = east * way_y - north * way_x
    cross = np.where(cross == 0, np.nan, cross)
    miles = (x[:, 0] * way_y - y[:, 0] * way_x) / cross
    share = (x[:, 0] * north - y[:, 0] * east) / cross
    found: FloatArray = miles[(share >= 0) & (share <= 1)]
    return found


def _is_land(lat_deg: float, lon_deg: float) -> bool:
    south, west = _tile_corner(lat_deg, lon_deg)
    segments, corner_is_land = read_coast(south, west)
    x, y = segments[:, 0::2] - west, segments[:, 1::2] - south
    length = math.hypot(lon_deg - west, lat_deg - south)
    away = _miles_to_coasts(x, y, (lon_deg - west) / length, (lat_deg - south) / length)
    crossings = int(((away > 0) & (away < length)).sum())
    return corner_is_land != (crossings % 2 == 1)


def _coast_near(lat_deg: float, lon_deg: float, miles: float) -> FloatArray:
    """Return piece of coast, (longitude, latitude, longitude, latitude)."""
    lat_reach = miles / 60
    lon_reach = lat_reach / math.cos(math.radians(lat_deg))
    corners = {
        _tile_corner(lat_deg + north * lat_reach, lon_deg + east * lon_reach)
        for north in (-1, 1)
        for east in (-1, 1)
    }
    near = []
    for corner in corners:
        segments, _ = read_coast(*corner)
        lon, lat = segments[:, 0::2], segments[:, 1::2]
        is_near = (
            (lon.min(axis=1) < lon_deg + lon_reach)
            & (lon.max(axis=1) > lon_deg - lon_reach)
            & (lat.min(axis=1) < lat_deg + lat_reach)
            & (lat.max(axis=1) > lat_deg - lat_reach)
        )
        near.append(segments[is_near])
    return np.concatenate(near)


def _tile_corner(lat_deg: float, lon_deg: float) -> tuple[int, int]:
    return (
        math.floor(lat_deg / LAND_TILE_DEG) * LAND_TILE_DEG,
        math.floor(lon_deg / LAND_TILE_DEG) * LAND_TILE_DEG,
    )


@cache
def read_coast(south: int, west: int) -> tuple[FloatArray, bool]:
    path = LAND / f"{south}_{west}.bin"
    if not path.exists():
        return np.zeros((0, 4)), False
    tile = decode_land_file(path.read_bytes())
    pieces = [np.hstack([line[:-1], line[1:]]) / 1e5 for line in tile.lines]
    return np.concatenate(pieces or [np.zeros((0, 4))]), tile.corner_is_land
