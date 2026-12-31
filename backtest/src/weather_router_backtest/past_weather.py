"""Fetches the wind that really came, and the HRRR forecasts of the older days."""

from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from functools import partial
from pathlib import Path

from weather_router_wind.box import Box
from weather_router_wind.older_hrrr import fetch_older_hrrr, open_archive
from weather_router_wind.series import (
    ECMWF_0_25_DEG_SERIES,
    ECMWF_SERIES,
    HRRR_SERIES,
    fetch_series,
)
from weather_router_wind.wind_file import WindForecast, encode_wind_file

from weather_router_backtest.forecast_jobs import forecast_path, started_before
from weather_router_backtest.plan import WEATHER, Group, Plan, Region, sailing_span

# A series also holds forecasts for the days to come. After a day only first hours are left.
SETTLED_AFTER = timedelta(days=1)
HOURS_BETWEEN_LONG_RUNS = 6
SERIES = {"HRRR": HRRR_SERIES, "ECMWF": ECMWF_SERIES, "ECMWF 0.25": ECMWF_0_25_DEG_SERIES}


@dataclass(frozen=True)
class PastFile:
    path: Path
    fetch: Callable[[], WindForecast]
    not_before: datetime
    """The series is not settled before."""


def came_path(region: Region, group: Group, model: str) -> Path:
    """The file with the wind that really came, by one model."""
    return WEATHER / region.name / "came" / group.name / f"{model}.wind"


def came_models(region: Region) -> tuple[str, ...]:
    """The best one first. RRFS is left out, because nobody has checked its hour 0 with buoys."""
    return tuple(model for model in region.models if model in SERIES)


def came_files(plan: Plan, groups: tuple[Group, ...]) -> Iterator[PastFile]:
    """One region after the other, as they are run."""
    for region in plan.regions:
        for group in groups:
            if region not in regions_of(plan, group):
                continue
            first_time, last_time = sailing_span(region, group.days, group.days_ahead)
            for model in came_models(region):
                yield PastFile(
                    came_path(region, group, model),
                    partial(fetch_series, SERIES[model], first_time, last_time, Box(*region.box)),
                    last_time + SETTLED_AFTER,
                )


def older_hrrr_files(plan: Plan, groups: tuple[Group, ...]) -> Iterator[PastFile]:
    archive = open_archive()
    for group in groups:
        if group.is_recent:
            continue
        for region in regions_of(plan, group):
            if "HRRR" not in region.models:
                continue
            newest = started_before(group.days[0], "HRRR")
            run_time = newest.replace(
                hour=newest.hour - newest.hour % HOURS_BETWEEN_LONG_RUNS, minute=0, second=0
            )
            yield PastFile(
                forecast_path(region, group.days[0], "HRRR"),
                partial(fetch_older_hrrr, archive, run_time, Box(*region.box)),
                run_time,
            )


def regions_of(plan: Plan, group: Group) -> tuple[Region, ...]:
    """Older days need the ensemble, because their ECMWF wind is member 0 of it."""
    return tuple(region for region in plan.regions if group.is_recent or region.has_ensemble)


def save_all(files: Iterator[PastFile]) -> int:
    """Return how many files could not be made. A file that is there is not fetched again.

    A server that refuses raises an error that ends the program, so it is not asked again.
    """
    failures = 0
    for file in files:
        name = file.path.relative_to(WEATHER)
        if file.path.exists():
            continue
        if file.not_before > datetime.now(UTC):
            print(f"Too early for {name}. Try again after {file.not_before:%Y-%m-%d %H:%M} UTC.")
            continue
        try:
            content = encode_wind_file(file.fetch())
        except ValueError as error:
            failures += 1
            print(f"Failed {name}: {error}", flush=True)
            continue
        file.path.parent.mkdir(parents=True, exist_ok=True)
        # Written under another name first, so that a stopped run leaves no half file behind.
        part = file.path.with_suffix(".part")
        part.write_bytes(content)
        part.rename(file.path)
        print(f"Wrote {name}, {len(content) / 1e6:.1f} MB", flush=True)
    return failures
