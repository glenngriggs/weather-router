"""Lists the forecasts to save for the days whose files are still in the weather bucket.

fetchForecasts.ts reads the list and downloads them with the code of the site itself.
"""

from collections.abc import Iterator
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path

from weather_router_backtest.plan import (
    MONDAY_WEDNESDAY_FRIDAY,
    WEATHER,
    Group,
    Place,
    Plan,
    Region,
    departure,
    planning_time,
    sailing_span,
)

# Measured delays from docs/SOURCES.md. A newer run was not there yet when the sailor looked.
HOURS_UNTIL_READY = {
    "HRRR": 1.7,
    "RRFS": 9.0,
    "ECMWF": 7.0,
    "ECMWF 0.25": 7.6,
    "ECMWF waves": 6.4,
    "Copernicus current": 12.0,
    "Copernicus current, thinned": 12.0,
    "ECMWF ensemble": 8.7,
    # The slowest of the coastal models that we use.
    "NOAA current": 3.5,
}
ENSEMBLE = "ECMWF ensemble"
COASTAL_CURRENT = "NOAA current"


@dataclass(frozen=True)
class ForecastJob:
    """One file to write, or a folder if there can be more. Times are in unix seconds."""

    model: str
    box: tuple[float, float, float, float]
    start: Place
    finish: Place
    started_before: int
    first_time: int
    last_time: int
    out: str


def coastal_current_jobs(plan: Plan) -> Iterator[ForecastJob]:
    """One for each departure, because the site takes fewer hours of it for a longer time."""
    for group in plan.groups:
        if not group.is_recent:
            continue
        for day in group.days:
            for region in plan.regions:
                if not region.has_coastal_current:
                    continue
                for days_ahead in group.days_ahead:
                    first_time = departure(day, days_ahead)
                    last_time = first_time + timedelta(hours=region.longest_hours)
                    out = coastal_current_folder(region, day, days_ahead)
                    yield _job(region, day, COASTAL_CURRENT, (first_time, last_time), out)


def coastal_current_folder(region: Region, day: date, days_ahead: int) -> Path:
    """Its files are in the order in which the site uses them."""
    return WEATHER / region.name / f"{day}" / f"{COASTAL_CURRENT}, {days_ahead} days ahead"


def ensemble_folder(region: Region, day: date) -> Path:
    return WEATHER / region.name / f"{day}" / ENSEMBLE


def forecast_jobs(plan: Plan, kind: str) -> Iterator[ForecastJob]:
    """Oldest recent day first, because the oldest files are deleted first."""
    for group in plan.groups:
        for day in group.days:
            for region in plan.regions:
                for model in _models(region, group, day, kind):
                    span = sailing_span(region, (day,), group.days_ahead)
                    is_folder = model == ENSEMBLE
                    out = (
                        ensemble_folder(region, day)
                        if is_folder
                        else forecast_path(region, day, model)
                    )
                    yield _job(region, day, model, span, out)


def _models(region: Region, group: Group, day: date, kind: str) -> tuple[str, ...]:
    if kind == "ensemble":
        # An ensemble takes as much space as all other files of a day.
        is_wanted = not group.is_recent or day.weekday() in MONDAY_WEDNESDAY_FRIDAY
        return (ENSEMBLE,) if region.has_ensemble and is_wanted else ()
    if not group.is_recent:
        return ()
    return (*region.models, *region.water)


def forecast_path(region: Region, day: date, model: str) -> Path:
    return WEATHER / region.name / f"{day}" / f"{model}.wind"


def left_out_note(path: Path) -> Path:
    """Stands in for a forecast that the site leaves out too, and says why.

    The newest run was too old to reach into the passage.
    """
    return path.with_suffix(".left-out.txt")


def started_before(day: date, model: str) -> datetime:
    """The sailor can only use a run that started before this."""
    return planning_time(day) - timedelta(hours=HOURS_UNTIL_READY[model])


def _job(
    region: Region, day: date, model: str, span: tuple[datetime, datetime], out: Path
) -> ForecastJob:
    first_time, last_time = span
    return ForecastJob(
        model=model,
        box=region.box,
        start=region.start,
        finish=region.finish,
        started_before=int(started_before(day, model).timestamp()),
        first_time=int(first_time.timestamp()),
        last_time=int(last_time.timestamp()),
        out=str(out),
    )
