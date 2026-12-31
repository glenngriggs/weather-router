"""Wind that buoys and shore stations measured in the last two days, brought to 10 m."""

import json
import math
import sys
import time
from collections.abc import Iterable, Iterator
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from itertools import groupby

from weather_router_wind import download
from weather_router_wind.download import DownloadError
from weather_router_wind.stations import NDBC_URL, Station, read_stations

HOUR_S = 3600
HOURS = 48
# NDBC has one file for each hour of the day with all stations in it, so 24 requests give a day.
# The day before comes from the file that the site already has. One file per station would hold
# both days, but takes more than 500 requests, and NDBC asks for as few as possible.
HOUR_FILES = 24
PAUSE_S = 1.0
SITE_DATA_URL = "https://glenngriggs.github.io/weather-router/data"
PUBLISHED_URL = f"{SITE_DATA_URL}/observations.json"
COLUMNS = ["#STN", "YY", "MM", "DD", "hh", "mm", "WDIR", "WSPD"]
# A reading counts for a full hour if it is at most this far from it.
LONGEST_FROM_HOUR_S = 15 * 60

MISSING = "MM"
# Airports write VRB when a light wind has no steady direction.
NO_DIRECTION = (MISSING, "VRB")
# NDBC also writes a missing speed as 99 m/s and a missing direction as 999 degrees.
MISSING_SPEED_M_PER_S = 99.0
FULL_CIRCLE_DEG = 360
KN_PER_M_PER_S = HOUR_S / 1852

MODEL_HEIGHT_M = 10.0
# How rough the sea is for the wind. With this value the log profile gives 1.110, 1.092 and
# 1.084 for buoys 44013, 41009 and 41047. NDBC's own wind at 10 m, made with the method of Liu
# and others (1979), is 1.110, 1.097 and 1.084 times the measured one there.
ROUGHNESS_M = 0.0001
# A few heights in the list are above the sea instead of above the ground, up to 224 m. A
# sensor that really is this high says little about the wind at 10 m.
LARGEST_HEIGHT_M = 60.0
SMALLEST_HEIGHT_M = 1.0
# A working sensor does not give the same speed and direction this many hours in a row.
STUCK_HOURS = 12


@dataclass(frozen=True)
class Reading:
    """The wind at the height of the sensor."""

    time_unix_s: int
    speed_m_per_s: float
    from_deg: int | None


@dataclass(frozen=True)
class HourWind:
    """Wind at 10 m. The direction is missing in a calm and at stations without a working vane."""

    speed_kn: float
    from_deg: int | None


@dataclass(frozen=True)
class Observations:
    json_text: str
    newest_hour_unix_s: int
    problem: str | None
    """Set if some readings are missing because a file of NDBC could not be read."""


class UnusableStationError(Exception):
    """The message is the reason, which goes into the file."""


def fetch_observations(now: datetime) -> Observations:
    last_hour = int(now.timestamp()) // HOUR_S * HOUR_S
    hours = range(last_hour - (HOURS - 1) * HOUR_S, last_hour + 1, HOUR_S)
    stations = read_stations()
    # NDBC cuts its files off in the middle of the hour that is 24 hours back.
    readings, unreadable_files = _read_hour_files(hours[-HOUR_FILES:])
    published = _read_published(hours)

    kept: list[dict[str, object]] = []
    left_out: list[dict[str, str]] = []
    newest_hours: list[int] = []
    for station_id in sorted(readings.keys() | published.keys()):
        try:
            station, factor = _usable_station(stations.get(station_id))
            new = readings.get(station_id, {})
            by_hour = published.get(station_id, {}) | {
                hour: _to_10_m(reading, factor) for hour, reading in new.items()
            }
            _check_not_stuck([by_hour[hour] for hour in sorted(by_hour)])
        except UnusableStationError as reason:
            left_out.append({"id": station_id, "reason": str(reason)})
            continue
        newest_hours.append(max(by_hour))
        series = [by_hour.get(hour) for hour in hours]
        kept.append(
            {
                "id": station_id,
                **asdict(station),
                "speed_kn": [wind and wind.speed_kn for wind in series],
                "from_deg": [wind and wind.from_deg for wind in series],
            }
        )
    if not kept:
        raise ValueError(f"NDBC has no wind from the last {HOUR_FILES} hours.")
    content = {"first_hour_unix_s": hours[0], "stations": kept, "left_out": left_out}
    return Observations(
        json_text=json.dumps(content, separators=(",", ":"), allow_nan=False),
        newest_hour_unix_s=max(newest_hours),
        problem=f"{unreadable_files} of {HOUR_FILES} files could not be read"
        if unreadable_files
        else None,
    )


def factor_to_10_m(height_m: float) -> float:
    """Return how much stronger the wind is at 10 m, from the log profile for neutral air."""
    return math.log(MODEL_HEIGHT_M / ROUGHNESS_M) / math.log(height_m / ROUGHNESS_M)


def parse_hour_file(text: str) -> Iterator[tuple[str, Reading]]:
    """Return the station and the reading for each line that has a wind speed."""
    lines = text.splitlines()
    if not lines or lines[0].split()[: len(COLUMNS)] != COLUMNS:
        raise ValueError(f"An hour file from NDBC does not start with the columns {COLUMNS}.")
    for line in lines:
        if line.startswith("#"):
            continue
        station_id, *moment, from_deg, speed = line.split()[: len(COLUMNS)]
        if speed == MISSING or float(speed) >= MISSING_SPEED_M_PER_S:
            continue
        has_direction = from_deg not in NO_DIRECTION and int(from_deg) <= FULL_CIRCLE_DEG
        year, month, day, hour, minute = map(int, moment)
        yield (
            station_id.upper(),
            Reading(
                time_unix_s=int(datetime(year, month, day, hour, minute, tzinfo=UTC).timestamp()),
                speed_m_per_s=float(speed),
                from_deg=int(from_deg) if has_direction and float(speed) > 0 else None,
            ),
        )


def choose_hourly(
    readings: Iterable[tuple[str, Reading]], hours: range
) -> dict[str, dict[int, Reading]]:
    """Return for each station and full hour the reading nearest to it."""
    chosen: dict[str, dict[int, Reading]] = {}
    for station_id, reading in readings:
        hour = round(reading.time_unix_s / HOUR_S) * HOUR_S
        away_s = abs(reading.time_unix_s - hour)
        if hour not in hours or away_s > LONGEST_FROM_HOUR_S:
            continue
        by_hour = chosen.setdefault(station_id, {})
        if hour not in by_hour or away_s < abs(by_hour[hour].time_unix_s - hour):
            by_hour[hour] = reading
    return chosen


def _read_hour_files(hours: range) -> tuple[dict[str, dict[int, Reading]], int]:
    """Return the readings and the number of files that could not be read."""
    readings: list[tuple[str, Reading]] = []
    unreadable = 0
    for hour_of_day in range(HOUR_FILES):
        try:
            content = download.read_file(f"{NDBC_URL}/hourly2/hour_{hour_of_day:02d}.txt")
            readings.extend(parse_hour_file(content.decode("latin-1")))
        except (DownloadError, ValueError) as error:
            print(f"An hour of measured wind is missing: {error}", file=sys.stderr)
            unreadable += 1
        time.sleep(PAUSE_S)
    return choose_hourly(readings, hours), unreadable


def _read_published(hours: range) -> dict[str, dict[int, HourWind]]:
    """Return what the site already has for these hours. Without it the file covers one day."""
    try:
        content = json.loads(download.read_file(PUBLISHED_URL))
        published: dict[str, dict[int, HourWind]] = {}
        for station in content["stations"]:
            pairs = zip(station["speed_kn"], station["from_deg"], strict=True)
            for index, (speed_kn, from_deg) in enumerate(pairs):
                hour = content["first_hour_unix_s"] + index * HOUR_S
                if hour in hours and speed_kn is not None:
                    published.setdefault(station["id"], {})[hour] = HourWind(speed_kn, from_deg)
    except (DownloadError, ValueError, KeyError, TypeError) as error:
        print(f"No readings from the day before: {error!r}", file=sys.stderr)
        return {}
    return published


def _usable_station(station: Station | None) -> tuple[Station, float]:
    """Return the station and the factor that brings its wind to 10 m."""
    if station is None:
        raise UnusableStationError("NDBC does not say where it is")
    height_m = station.anemometer_height_m
    if height_m is None:
        raise UnusableStationError("NDBC does not say how high it measures the wind")
    if not SMALLEST_HEIGHT_M <= height_m <= LARGEST_HEIGHT_M:
        raise UnusableStationError(f"a sensor at {height_m} m says little about the wind at 10 m")
    return station, factor_to_10_m(height_m)


def _to_10_m(reading: Reading, factor: float) -> HourWind:
    speed_kn = reading.speed_m_per_s * KN_PER_M_PER_S * factor
    return HourWind(round(speed_kn, 1), reading.from_deg)


def _check_not_stuck(series: list[HourWind]) -> None:
    longest = max((len(list(same)) for _, same in groupby(series)), default=0)
    if longest >= STUCK_HOURS:
        raise UnusableStationError(f"its reading did not change for {longest} hours")
