"""Checks each boat against its races and gives it a grade."""

from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from statistics import mean, median
from typing import Any

from weather_router_boats.races import (
    RaceCheck,
    Result,
    Weather,
    compare,
    errors_when_left_out,
    sail,
)
from weather_router_boats.sensitivity import WITHOUT_SOURCE, arrival_changes
from weather_router_boats.spec_files import read_specs

SPECS_OF = {
    "F-27": "f-27",
    "F-27 Formula": "f-27-formula",
    "F-28R": "f-28r",
    "F-31R": "f-31r",
    "Corsair 37": "corsair-37-cr",
    "First 36.7": "first-36.7",
    "J/109": "j-109",
}
LARGEST_ERROR = 0.10
LARGEST_CHANGE = 0.05
"""In arrival time, from a weight or board size that no source gives."""
FEWEST_RACES = 5
MANY_RACES = 15
"""A boat with at least this many races gets an A instead of a B."""
GUESSED_PERFORMANCE = {"race": 0.95, "passage": 0.85, "day_sail": 0.80}
"""Of the speed in the table, for a boat with too few races."""
SHORT_CREW_MARGIN = {"passage": 0.10, "day_sail": 0.15}
"""Taken off for a crew of two or a family. A guess: we have no tracks of cruising boats."""


@dataclass(frozen=True)
class BoatCheck:
    boat_type: str
    crew: str
    races: list[RaceCheck]
    slower_middle: float | None
    """Real time over the table's time, for the middle race. None if no race has an answer."""
    error: float | None
    """Mean error for a race that did not help to set the factor. Needs two events."""
    change: float
    """The largest change in arrival time from a weight or board size without a source."""
    unanswered: list[str]
    """Races for which the router found no route, with the reason. They are misses without a
    number, so they are not in the error, but a boat with one gets no grade."""

    @property
    def grade(self) -> str | None:
        if self.error is None or len(self.races) < FEWEST_RACES or self.error > LARGEST_ERROR:
            return None
        if self.change >= LARGEST_CHANGE or self.unanswered:
            return None
        return "A" if len(self.races) >= MANY_RACES else "B"


def check_boats(results: list[Result], tables: Path, weather: Weather) -> list[BoatCheck]:
    groups: dict[tuple[str, str], list[Result]] = defaultdict(list)
    for result in results:
        if result.boat_type in SPECS_OF:
            groups[result.boat_type, result.crew].append(result)
    changes = {boat_type: _largest_change(SPECS_OF[boat_type]) for boat_type, _ in groups}
    checks = []
    for (boat_type, crew), group in sorted(groups.items()):
        hours = sail(tables / f"{SPECS_OF[boat_type]}-light.json", group, weather)
        races = compare(group, hours)
        pairs = list(zip(group, hours, strict=True))
        reasons = {f"{r.race.name}: {time}" for r, time in pairs if isinstance(time, str)}
        errors = errors_when_left_out(races)
        checks.append(
            BoatCheck(
                boat_type,
                crew,
                races,
                slower_middle=median(race.slower for race in races) if races else None,
                error=mean(abs(error) for error in errors) if errors else None,
                change=changes[boat_type],
                unanswered=sorted(reasons),
            )
        )
    return checks


def _largest_change(boat_id: str) -> float:
    changes = arrival_changes(read_specs(boat_id))
    return max(abs(changes[name]) for name in WITHOUT_SOURCE)


def for_the_site(checks: list[BoatCheck], boat_ids: list[str]) -> dict[str, Any]:
    """What the site shows about each boat and its races, by the name of the spec file."""
    full_crews = {SPECS_OF[check.boat_type]: check for check in checks if check.crew == "full"}
    # Few races have a fleet of one trimaran type, so one number from all fleets has to do.
    races = [race for check in full_crews.values() for race in check.races]
    fast_quarter = median([race.fast_quarter for race in races if race.fast_quarter] or [1.0])
    return {boat_id: _site_boat(full_crews.get(boat_id), fast_quarter) for boat_id in boat_ids}


def _site_boat(check: BoatCheck | None, fast_quarter: float) -> dict[str, Any]:
    if check is None:
        return {
            "grade": None,
            "error": None,
            "largest_change_without_source": None,
            "races": [],
            "races_without_answer": 0,
            "performance": GUESSED_PERFORMANCE,
            "performance_is_guessed": True,
        }
    performance = GUESSED_PERFORMANCE
    has_enough_races = len(check.races) >= FEWEST_RACES
    if has_enough_races and check.slower_middle:
        middle = 1 / check.slower_middle
        performance = {"race": middle / fast_quarter} | {
            mode: middle - margin for mode, margin in SHORT_CREW_MARGIN.items()
        }
    return {
        "grade": check.grade,
        "error": check.error,
        "largest_change_without_source": check.change,
        "races": [
            {
                "event": race.race.event,
                "year": race.race.year,
                "course": race.race.course_id,
                "boats": race.boats,
                "real_over_table_time": round(race.slower, 3),
            }
            for race in check.races
        ],
        "races_without_answer": len(check.unanswered),
        "performance": {mode: round(share, 2) for mode, share in performance.items()},
        "performance_is_guessed": not has_enough_races,
    }


def describe(check: BoatCheck) -> str:
    """The check as text, with a line for each race."""
    error = "not known" if check.error is None else f"{check.error:.1%}"
    lines = [
        f"{check.boat_type}, {check.crew} crew: {len(check.races)} races, error {error}, "
        f"grade {check.grade or 'none'}",
        f"  weight or board without a source: up to {check.change:.1%} of the arrival time",
    ]
    if check.slower_middle:
        lines.append(f"  middle boats take {check.slower_middle:.2f} times as long as the table")
    for race in sorted(check.races, key=lambda race: (race.race.event, race.race.year)):
        lines.append(f"  {race.slower:.2f}  {race.race.name}, boats: {race.boats}")
    lines.extend(f"  no route  {reason}" for reason in check.unanswered)
    return "\n".join(lines)
