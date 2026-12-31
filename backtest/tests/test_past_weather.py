from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from weather_router_wind.wind_file import WindForecast

from weather_router_backtest import past_weather
from weather_router_backtest.past_weather import PastFile, came_files, save_all
from weather_router_backtest.plan import read_plan


def refuse() -> WindForecast:
    raise ValueError("The archive has a hole.")


def must_not_run() -> WindForecast:
    raise AssertionError("This file must not be fetched.")


def test_a_failed_file_is_counted_and_the_rest_is_not_fetched_again(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(past_weather, "WEATHER", tmp_path)
    past = datetime.now(UTC) - timedelta(days=9)
    (tmp_path / "there.wind").touch()
    files = [
        PastFile(tmp_path / "there.wind", must_not_run, past),
        PastFile(tmp_path / "too-early.wind", must_not_run, datetime.now(UTC) + timedelta(days=1)),
        PastFile(tmp_path / "broken.wind", refuse, past),
    ]

    assert save_all(iter(files)) == 1

    output = capsys.readouterr().out
    assert "Too early for too-early.wind" in output
    assert "Failed broken.wind: The archive has a hole." in output


def test_what_came_is_kept_until_the_slowest_boat_of_the_last_day_is_in() -> None:
    plan = read_plan()
    files = {
        f"{file.path.parent.name}/{file.path.stem}": file for file in came_files(plan, plan.groups)
    }
    week = files["2026-10-05/HRRR"]
    # The last boat leaves on Saturday night, two days ahead of Friday, and can take 84 hours.
    assert week.not_before >= datetime(2026, 10, 12, 0, tzinfo=UTC) + timedelta(hours=84)
