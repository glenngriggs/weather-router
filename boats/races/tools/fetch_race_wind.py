"""Fetches the past HRRR wind for every race that has results.

Run it with the environment of the weather project:
uv run --project weather python boats/races/tools/fetch_race_wind.py [EVENT ...]
Files that are already there are skipped, so it can be stopped and started again.
"""

import argparse
import json
import math
import sys
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from weather_router_wind.box import Box
from weather_router_wind.download import DownloadError
from weather_router_wind.past import fetch_past_wind
from weather_router_wind.wind_file import encode_wind_file

RACES = Path(__file__).resolve().parent.parent
WEATHER = RACES / "weather"

# The Great Lakes come first, because most results are from there.
EVENTS = (
    "chicago-mackinac",
    "bayview-mackinac",
    "queens-cup",
    "super-mac",
    "lake-ontario-300",
    "trans-superior",
    "st-clair-solo",
    "swiftsure",
    "southern-straits",
    "round-the-county",
    "van-isle-360",
    "farallones-doublehanded",
    "newport-ensenada",
)

MARGIN_DEG = 0.7
TIME_BEFORE_START = timedelta(hours=1)
# The router may be slower than the slowest boat, and it needs wind until it is done.
SLOWER_THAN_SLOWEST_BOAT = 1.4
TIME_AFTER_FINISH = timedelta(hours=6)


@dataclass(frozen=True)
class Race:
    """One course of one event in one year."""

    name: str
    first_hour: datetime
    last_hour: datetime
    box: Box


def main() -> None:
    parser = argparse.ArgumentParser(description="download past wind for the races")
    parser.add_argument("events", nargs="*", metavar="EVENT", help="all events if left out")
    events: list[str] = parser.parse_args().events or list(EVENTS)
    WEATHER.mkdir(exist_ok=True)
    failed = False
    for race in (race for event in events for race in races_of(event)):
        try:
            fetch(race)
        except (DownloadError, ValueError) as error:
            failed = True
            print(f"{race.name}: failed. {error}", flush=True)
    sys.exit(1 if failed else 0)


def races_of(event: str, wind_archive: str = "HRRR") -> Iterator[Race]:
    content = json.loads((RACES / f"{event}.json").read_text())
    for course in content["courses"]:
        if course["wind_archive"] != wind_archive:
            continue
        for year in course["years"]:
            results = [
                result
                for result in content["results"]
                if (result["year"], result["course"]) == (year, course["id"])
            ]
            if results:
                yield _race(f"{event}-{year}-{course['id']}", course["points"], results)


def _race(name: str, points: list[dict[str, Any]], results: list[dict[str, Any]]) -> Race:
    starts = [datetime.fromisoformat(result["start_utc"]) for result in results]
    longest = timedelta(seconds=max(result["elapsed_s"] for result in results))
    end = max(starts) + longest * SLOWER_THAN_SLOWEST_BOAT + TIME_AFTER_FINISH
    return Race(
        name,
        first_hour=_full_hour(min(starts) - TIME_BEFORE_START),
        last_hour=_full_hour(end + timedelta(minutes=59)),
        box=_box_around(points),
    )


def _full_hour(time: datetime) -> datetime:
    return time.astimezone(UTC).replace(minute=0, second=0, microsecond=0)


def _box_around(points: list[dict[str, Any]]) -> Box:
    lats = [point["lat_deg"] for point in points]
    lons = [point["lon_deg"] for point in points]
    # A degree of longitude is shorter than one of latitude. The margin is the same in miles.
    lon_margin_deg = MARGIN_DEG / math.cos(math.radians(max(lats)))
    return Box(
        round(min(lats) - MARGIN_DEG, 2),
        round(min(lons) - lon_margin_deg, 2),
        round(max(lats) + MARGIN_DEG, 2),
        round(max(lons) + lon_margin_deg, 2),
    )


def fetch(race: Race) -> None:
    path = WEATHER / f"{race.name}.wind"
    if path.exists():
        print(f"{race.name}: already there", flush=True)
        return
    past = fetch_past_wind(race.first_hour, race.last_hour, race.box)
    # Written under another name first, so that a stopped run leaves no half file behind.
    unfinished = path.with_suffix(".part")
    unfinished.write_bytes(encode_wind_file(past.wind))
    unfinished.rename(path)
    filled = [f"{hour:%Y-%m-%d %H} (hour {ahead})" for hour, ahead in past.hours_ahead.items()]
    print(
        f"{race.name}: {len(past.wind.valid_times_unix_s)} hours from "
        f"{race.first_hour:%Y-%m-%d %H} UTC, {path.stat().st_size / 1e6:.1f} MB. "
        f"Hours taken from an older run: {', '.join(filled) or 'none'}",
        flush=True,
    )


if __name__ == "__main__":
    main()
