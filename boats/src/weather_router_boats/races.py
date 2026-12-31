"""Compares the speed tables with elapsed times of real races.

For each result the router sails the same course from the same start in the wind of that day.
It always finds the best route, and real crews do not, so real times are usually longer. One
number per boat, the performance factor, takes that up.
"""

import json
import subprocess
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from pathlib import Path
from statistics import median, quantiles

ROOT = Path(__file__).parents[3]
RACES = ROOT / "boats" / "races"
ROUTER = ROOT / "target" / "release" / "weather-router"
STRONG_TIDE = (
    "race-to-alaska",
    "round-the-county",
    "southern-straits",
    "swiftsure",
    "van-isle-360",
)
"""Races where the tide moves whole fleets by up to 40 percent. They need a current to count."""
SMALL_CREWS = ("solo", "two")
SMALLEST_FLEET = 4
"""Boats of one type in one race, to tell a fast quarter from the middle."""


class Wind(StrEnum):
    """Which past wind to sail in. Each is the end of a file name."""

    ARCHIVED = "wind"
    """HRRR as it was stored, or ECMWF where HRRR has none."""
    BUOYS = "measured.wind"
    """Corrected with the buoys of that day."""
    HABITS = "corrected.wind"
    """Corrected for the steady habits of HRRR."""


@dataclass(frozen=True)
class Weather:
    wind: Wind = Wind.BUOYS
    has_waves: bool = True


@dataclass(frozen=True)
class Race:
    """One event in one year over one course."""

    event: str
    year: int
    course_id: str
    course: tuple[tuple[float, float], ...]

    @property
    def name(self) -> str:
        return f"{self.event} {self.year} {self.course_id}"

    @property
    def wind_file(self) -> Path:
        return self._weather_file(Wind.ARCHIVED)

    def wind_file_of(self, wind: Wind) -> Path:
        """The archived wind takes over where a correction was not possible."""
        chosen = self._weather_file(wind)
        return chosen if chosen.exists() else self.wind_file

    @property
    def current_file(self) -> Path:
        """Exists only for races in tidal water with a known current."""
        return self._weather_file("current")

    @property
    def wave_file(self) -> Path:
        return self._weather_file("waves")

    def _weather_file(self, kind: str) -> Path:
        return RACES / "weather" / f"{self.event}-{self.year}-{self.course_id}.{kind}"


@dataclass(frozen=True)
class Result:
    race: Race
    boat_type: str
    crew: str
    """solo, two or full. Results that name no crew size are from crewed divisions."""
    start_unix_s: float
    hours: float


@dataclass(frozen=True)
class RaceCheck:
    """How one race of a boat type compares with its table."""

    race: Race
    boats: int
    slower: float
    """Middle real time over the table's time."""
    fast_quarter: float | None = None
    """Time of the faster quarter over the middle. Boats in one race share the wind, so this
    is about the crews. None for a small fleet."""


def read_results(events: Iterable[str] | None = None) -> list[Result]:
    """All results that can be checked: a known version of the boat, and known wind and tide."""
    results = []
    for path in sorted(RACES.glob("*.json")):
        if events is not None and path.stem not in events:
            continue
        content = json.loads(path.read_text())
        courses = {
            course["id"]: tuple((p["lat_deg"], p["lon_deg"]) for p in course["points"])
            for course in content["courses"]
        }
        for row in content["results"]:
            race = Race(path.stem, row["year"], row["course"], courses[row["course"]])
            has_tide = race.event not in STRONG_TIDE or race.current_file.exists()
            if not (row["version_known"] and race.wind_file.exists() and has_tide):
                continue
            start = datetime.fromisoformat(row["start_utc"]).timestamp()
            hours = row["elapsed_s"] / 3600
            crew = row["crew"] if row["crew"] in SMALL_CREWS else "full"
            results.append(Result(race, row["boat_type"], crew, start, hours))
    return results


def sail(table: Path, results: list[Result], weather: Weather) -> list[float | str]:
    """The hours a table needs for the course of each result, or why it has no answer."""
    return sail_courses([course_line(table, result, weather) for result in results])


def course_line(table: Path, result: Result, weather: Weather) -> str:
    """One line of input for the router."""
    race = result.race
    line = {
        "boat": str(table),
        "wind": str(race.wind_file_of(weather.wind)),
        "current": str(race.current_file) if race.current_file.exists() else None,
        "waves": str(race.wave_file) if weather.has_waves else None,
        "start_unix_s": result.start_unix_s,
        "course": race.course,
    }
    return json.dumps(line)


def sail_courses(lines: list[str]) -> list[float | str]:
    """Runs the router on one course per line. Without an answer it gives the reason."""
    different = list(dict.fromkeys(lines))
    done = subprocess.run(
        [ROUTER, "sail-courses"],
        input="\n".join(different),
        capture_output=True,
        text=True,
        cwd=ROOT,
    )
    if done.returncode != 0:
        raise RuntimeError(done.stderr)
    answers = dict(zip(different, done.stdout.splitlines(), strict=True))
    return [
        answers[line] if answers[line].startswith("leg") else float(answers[line]) for line in lines
    ]


def compare(results: list[Result], table_hours: list[float | str]) -> list[RaceCheck]:
    """Boats of one type in the same race count once, through the one in the middle."""
    by_race: dict[Race, list[float]] = defaultdict(list)
    for result, hours in zip(results, table_hours, strict=True):
        if not isinstance(hours, str):
            by_race[result.race].append(result.hours / hours)
    return [_race_check(race, ratios) for race, ratios in by_race.items()]


def _race_check(race: Race, ratios: list[float]) -> RaceCheck:
    middle = median(ratios)
    has_fleet = len(ratios) >= SMALLEST_FLEET
    fast_quarter = quantiles(ratios, n=4)[0] / middle if has_fleet else None
    return RaceCheck(race, len(ratios), middle, fast_quarter)


def errors_when_left_out(checks: list[RaceCheck]) -> list[float]:
    """Predicted over real time, less 1. The races of the same event do not set the factor.

    Two days of one weekend share their wind and their crews, so one would help the other.
    """
    errors = []
    for check in checks:
        weekend = (check.race.event, check.race.year)
        others = [c.slower for c in checks if (c.race.event, c.race.year) != weekend]
        if others:
            errors.append(median(others) / check.slower - 1)
    return errors
