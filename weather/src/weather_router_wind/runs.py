"""Finds the newest model run that has all its files."""

from dataclasses import dataclass
from datetime import datetime, timedelta

from weather_router_wind import download
from weather_router_wind.model import Model

# Every model here starts a full run at least four times a day, so two days hold many.
SEARCH_BACK_HOURS = 48


@dataclass(frozen=True)
class RunChoice:
    """The run to use, with a sentence for the user if a newer one is not complete."""

    run_time: datetime
    note: str | None


def newest_complete_run(model: Model, hours: int, now: datetime) -> RunChoice:
    """Look only at runs that reach the wanted number of hours."""
    newest_incomplete: datetime | None = None
    this_hour = now.replace(minute=0, second=0, microsecond=0)
    for hours_back in range(SEARCH_BACK_HOURS + 1):
        run_time = this_hour - timedelta(hours=hours_back)
        available = model.forecast_hours(run_time)
        if not available or available[-1] < hours:
            continue
        expected = _expected_files(model, run_time)
        present = expected & download.list_files(model.bucket_url, model.file_prefix(run_time))
        if present == expected:
            return RunChoice(run_time, _note(model, newest_incomplete, run_time))
        # A run without any files has not started to arrive, which is normal and needs no note.
        if present and newest_incomplete is None:
            newest_incomplete = run_time
    raise ValueError(
        f"No complete {model.name} run with {hours} hours in the last {SEARCH_BACK_HOURS} hours."
    )


def _expected_files(model: Model, run_time: datetime) -> set[str]:
    hours = model.forecast_hours(run_time)
    data_files = {model.data_file(run_time, hour) for hour in hours}
    return data_files | {model.index_file(run_time, hour) for hour in hours}


def _note(model: Model, incomplete: datetime | None, used: datetime) -> str | None:
    if incomplete is None:
        return None
    used_time = f"{used:%H:%M}" if used.date() == incomplete.date() else f"{used:%H:%M on %B %-d}"
    return f"{model.name} run from {incomplete:%H:%M} is not complete. Using {used_time}."
