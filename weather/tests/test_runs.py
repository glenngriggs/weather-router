from datetime import UTC, datetime, timedelta

import pytest
from fakes import FakeBucket

from weather_router_wind import download
from weather_router_wind.ecmwf_open_data import ECMWF_0_25_DEG
from weather_router_wind.model import Model
from weather_router_wind.noaa_grib import HRRR, RRFS
from weather_router_wind.runs import newest_complete_run

NOW = datetime(2026, 12, 30, 14, 20, tzinfo=UTC)


def at(hour: int) -> datetime:
    return NOW.replace(hour=hour, minute=0)


def add_run(bucket: FakeBucket, model: Model, run_time: datetime) -> None:
    for hour in model.forecast_hours(run_time):
        bucket.files[model.data_file(run_time, hour)] = b""
        bucket.files[model.index_file(run_time, hour)] = b""


@pytest.mark.parametrize("model", [RRFS, ECMWF_0_25_DEG])
def test_incomplete_run_falls_back_and_says_so(
    model: Model, monkeypatch: pytest.MonkeyPatch
) -> None:
    bucket = FakeBucket(model.bucket_url)
    monkeypatch.setattr(download, "_get", bucket.get)
    add_run(bucket, model, at(6))
    add_run(bucket, model, at(12))
    choice = newest_complete_run(model, 24, NOW)
    assert (choice.run_time, choice.note) == (at(12), None)

    del bucket.files[model.data_file(at(12), 45)]
    choice = newest_complete_run(model, 24, NOW)
    assert choice.run_time == at(6)
    assert choice.note == f"{model.name} run from 12:00 is not complete. Using 06:00."


def test_note_gives_the_date_when_the_run_is_from_another_day(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bucket = FakeBucket(HRRR.bucket_url)
    monkeypatch.setattr(download, "_get", bucket.get)
    add_run(bucket, HRRR, at(12) - timedelta(days=1))
    bucket.files[HRRR.data_file(at(12), 0)] = b""
    choice = newest_complete_run(HRRR, 48, NOW)
    assert choice.note == "HRRR run from 12:00 is not complete. Using 12:00 on December 29."


def test_run_that_has_not_started_to_arrive_needs_no_note(monkeypatch: pytest.MonkeyPatch) -> None:
    bucket = FakeBucket(RRFS.bucket_url)
    monkeypatch.setattr(download, "_get", bucket.get)
    add_run(bucket, RRFS, at(6))
    choice = newest_complete_run(RRFS, 24, NOW)
    assert (choice.run_time, choice.note) == (at(6), None)


def test_short_runs_are_used_only_when_they_reach_far_enough(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bucket = FakeBucket(HRRR.bucket_url)
    monkeypatch.setattr(download, "_get", bucket.get)
    add_run(bucket, HRRR, at(12))
    add_run(bucket, HRRR, at(13))
    assert newest_complete_run(HRRR, 18, NOW).run_time == at(13)
    assert newest_complete_run(HRRR, 19, NOW).run_time == at(12)


def test_no_complete_run_is_an_error(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(download, "_get", FakeBucket(HRRR.bucket_url).get)
    with pytest.raises(ValueError, match="No complete HRRR run with 24 hours"):
        newest_complete_run(HRRR, 24, NOW)
