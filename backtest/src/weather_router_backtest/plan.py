"""Which passages are sailed on which days. The rules are explained in docs/BACKTEST.md."""

import json
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

FOLDER = Path(__file__).resolve().parents[2]
WEATHER = FOLDER / "weather"
CASES = FOLDER.parent / "tests/cases"

# Of the weeks and of the months, every third one is held back.
HELD_BACK_EVERY = 3
SAILING_DAYS_A_WEEK = 5
MONTHS_A_YEAR = 12
# The sailor looks at the forecast at this hour UTC and can leave two hours later.
PLANNING_HOUR = 22
FIRST_DEPARTURE = timedelta(hours=2)
RECENT_DAYS_AHEAD = (0, 1, 2)
# Three days ahead would take more space than we have, and the recent days answer that question.
OLDER_DAYS_AHEAD = (0,)
# Every second sailing day, for what takes too much space or time to do on all of them.
MONDAY_WEDNESDAY_FRIDAY = (0, 2, 4)

Place = tuple[float, float]
"""Latitude and longitude in degrees."""


@dataclass(frozen=True)
class Mark:
    place: Place
    side: str
    """The side of the boat on which the mark is left: port or starboard."""


@dataclass(frozen=True)
class Region:
    name: str
    title: str
    box: tuple[float, float, float, float]
    """South, west, north and east."""
    start: Place
    marks: tuple[Mark, ...]
    finish: Place
    models: tuple[str, ...]
    """The models that the site uses there, the best one first."""
    water: tuple[str, ...]
    """Models of waves and current that are saved as well."""
    has_ensemble: bool
    """Also decides if there are older days, because their ECMWF wind is member 0 of it."""
    has_coastal_current: bool
    """NOAA has a model of the current for a coast or lake on the way."""
    has_fewer_passages: bool
    """The course takes so long to plan that only every second day is sailed, without days ahead."""
    longest_hours: int
    """Time for the slowest boat in light wind. Weather is kept for that long."""


@dataclass(frozen=True)
class Group:
    """Days next to each other, that share one file of the wind that really came."""

    name: str
    days: tuple[date, ...]
    days_ahead: tuple[int, ...]
    """How many days after the forecast the boat leaves. Each is a passage of its own."""
    is_held_back: bool
    is_recent: bool
    """The weather bucket still had every forecast that the site would have used."""


@dataclass(frozen=True)
class Plan:
    boats: tuple[str, ...]
    regions: tuple[Region, ...]
    groups: tuple[Group, ...]


def read_plan(path: Path = FOLDER / "plan.json") -> Plan:
    content = json.loads(path.read_text())
    weeks, months = content["weeks"], content["months"]
    recent = _weeks(date.fromisoformat(weeks["first_monday"]), weeks["count"])
    older = _months(months["first"], months["last"], months["day"])
    regions = [
        Region(
            name=region["name"],
            title=region["title"],
            box=tuple(region["box"]),
            start=tuple(region["start"]),
            marks=_marks_of(region["marks_of_case"]) if "marks_of_case" in region else (),
            finish=tuple(region["finish"]),
            models=tuple(region["models"]),
            water=tuple(region["water"]),
            has_ensemble=region["has_ensemble"],
            has_coastal_current=region.get("has_coastal_current", False),
            has_fewer_passages=region.get("has_fewer_passages", False),
            longest_hours=region["longest_hours"],
        )
        for region in content["regions"]
    ]
    return Plan(tuple(content["boats"]), tuple(regions), (*recent, *older))


def groups_named(plan: Plan, names: list[str]) -> tuple[Group, ...]:
    """Return all groups if there are no names."""
    if unknown := set(names) - {group.name for group in plan.groups}:
        raise ValueError(f"The plan has no group {', '.join(sorted(unknown))}.")
    return tuple(group for group in plan.groups if not names or group.name in names)


def _marks_of(case: str) -> tuple[Mark, ...]:
    content = json.loads((CASES / f"{case}.json").read_text())
    return tuple(
        Mark((mark["lat_deg"], mark["lon_deg"]), mark["side"]) for mark in content["marks"]
    )


def planning_time(day: date) -> datetime:
    return datetime(day.year, day.month, day.day, PLANNING_HOUR, tzinfo=UTC)


def departure(day: date, days_ahead: int) -> datetime:
    return planning_time(day) + FIRST_DEPARTURE + timedelta(days=days_ahead)


def sailing_span(
    region: Region, days: tuple[date, ...], days_ahead: tuple[int, ...]
) -> tuple[datetime, datetime]:
    """From the first departure on these days to the end of the slowest passage."""
    last_departure = departure(days[-1], days_ahead[-1])
    return departure(days[0], 0), last_departure + timedelta(hours=region.longest_hours)


def sailed_days(region: Region, group: Group) -> tuple[date, ...]:
    if not (region.has_fewer_passages and group.is_recent):
        return group.days
    return tuple(day for day in group.days if day.weekday() in MONDAY_WEDNESDAY_FRIDAY)


def sailed_days_ahead(region: Region, group: Group) -> tuple[int, ...]:
    return group.days_ahead[:1] if region.has_fewer_passages else group.days_ahead


def _weeks(first_monday: date, count: int) -> Iterator[Group]:
    """Monday to Friday. The weekend keeps the weather of two weeks apart."""
    for week in range(count):
        monday = first_monday + timedelta(weeks=week)
        yield Group(
            name=f"{monday:%Y-%m-%d}",
            days=tuple(monday + timedelta(days=day) for day in range(SAILING_DAYS_A_WEEK)),
            days_ahead=RECENT_DAYS_AHEAD,
            is_held_back=_is_held_back(week),
            is_recent=True,
        )


def _months(first: str, last: str, day: int) -> Iterator[Group]:
    first_month, last_month = _month_number(first), _month_number(last)
    for number in range(first_month, last_month + 1):
        year, month = divmod(number, MONTHS_A_YEAR)
        only_day = date(year, month + 1, day)
        yield Group(
            name=f"{only_day:%Y-%m-%d}",
            days=(only_day,),
            days_ahead=OLDER_DAYS_AHEAD,
            is_held_back=_is_held_back(number - first_month),
            is_recent=False,
        )


def _month_number(text: str) -> int:
    year, month = map(int, text.split("-"))
    return year * MONTHS_A_YEAR + month - 1


def _is_held_back(position: int) -> bool:
    return position % HELD_BACK_EVERY == HELD_BACK_EVERY - 1
