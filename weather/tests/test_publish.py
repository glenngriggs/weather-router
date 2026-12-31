import dataclasses
import json
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from weather_router_wind import download, publish
from weather_router_wind.download import DownloadError, MissingFileError
from weather_router_wind.observations import SITE_DATA_URL, Observations
from weather_router_wind.wind_file import Crop, LatLonGrid, WaveForecast, encode_wave_file

WAVES = WaveForecast(
    model="Test waves",
    source="https://example.org/",
    run_time_unix_s=1798700400,
    model_last_time_unix_s=1798704000,
    valid_times_unix_s=[1798700400],
    grid=LatLonGrid(
        first_lat_deg=42,
        lat_step_deg=0.1,
        first_lon_deg=-87,
        lon_step_deg=0.1,
        model_rows=2,
        model_columns=2,
        wraps=False,
    ),
    crop=Crop(first_row=0, first_column=0, rows=2, columns=2),
    height_m=np.ones((1, 2, 2)),
    period_s=np.ones((1, 2, 2)),
    east_m=np.ones((1, 2, 2)),
    north_m=np.zeros((1, 2, 2)),
)


RUN_TIME = datetime.fromtimestamp(WAVES.run_time_unix_s, UTC)


def lake_file(run_time_unix_s: int) -> bytes:
    times = [run_time_unix_s]
    return encode_wave_file(
        dataclasses.replace(WAVES, run_time_unix_s=run_time_unix_s, valid_times_unix_s=times)
    )


def set_up(
    monkeypatch: pytest.MonkeyPatch, published: dict[str, bytes], newest: datetime | None
) -> None:
    """Fake an NDBC that is down, NOMADS with this newest run, and the lake files of the site."""

    def refuse(now: datetime) -> Observations:
        raise DownloadError("NDBC answered 403 Forbidden.")

    def find_run(now: datetime) -> datetime:
        if newest is None:
            raise DownloadError("NOMADS answered 503.")
        return newest

    def read_site(url: str) -> bytes:
        lake = url.removeprefix(f"{SITE_DATA_URL}/lake-waves/").removesuffix(".wind")
        if lake not in published:
            raise MissingFileError(f"{url} answered 404 Not Found.")
        return published[lake]

    monkeypatch.setattr(publish, "fetch_observations", refuse)
    monkeypatch.setattr(publish, "newest_run", find_run)
    monkeypatch.setattr(publish, "fetch_lake_waves", lambda run_time: {"erie": WAVES})
    monkeypatch.setattr(download, "read_file", read_site)


def run(folder: Path) -> tuple[dict[str, Any], dict[str, bytes]]:
    publish.publish(folder)
    lakes = {path.stem: path.read_bytes() for path in (folder / "lake-waves").glob("*")}
    return json.loads((folder / "status.json").read_text()), lakes


def test_failed_source_is_recorded_and_its_old_file_is_removed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    set_up(monkeypatch, published={}, newest=RUN_TIME)
    (tmp_path / "observations.json").write_text("from an older run")
    status, lakes = run(tmp_path)
    assert not (tmp_path / "observations.json").exists()
    problem = "DownloadError: NDBC answered 403 Forbidden."
    assert status["observations"] == {"newest_data_unix_s": None, "problem": problem}
    assert lakes["erie"].startswith(b"WIND\x01")
    assert status["lake_waves"]["newest_data_unix_s"] == WAVES.run_time_unix_s
    assert status["lake_waves"]["problem"] is None
    assert list(status["lake_waves"]["areas"]) == ["erie"]


def test_the_same_run_is_not_downloaded_twice(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    published = {"huron": lake_file(WAVES.run_time_unix_s)}
    set_up(monkeypatch, published, newest=RUN_TIME)
    status, lakes = run(tmp_path)
    assert lakes == published
    assert status["lake_waves"]["problem"] is None


def test_lake_waves_stay_with_the_age_of_the_oldest_when_noaa_is_down(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    yesterday = int(time.time()) - 24 * 3600
    good = {"huron": lake_file(yesterday), "erie": lake_file(yesterday + 6 * 3600)}
    bad = {
        "ontario": b"<html>",
        "michigan": lake_file(yesterday)[:-20],
        "superior": lake_file(int(time.time()) + 3600),
    }
    set_up(monkeypatch, good | bad, newest=None)
    status, lakes = run(tmp_path)
    assert lakes == good
    assert status["lake_waves"]["newest_data_unix_s"] == yesterday
    assert status["lake_waves"]["problem"] == "DownloadError: NOMADS answered 503."


def test_files_from_another_run_are_replaced(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    run_time_unix_s = WAVES.run_time_unix_s
    mixed = {"erie": lake_file(run_time_unix_s), "huron": lake_file(run_time_unix_s - 6 * 3600)}
    set_up(monkeypatch, mixed, newest=RUN_TIME)
    _, lakes = run(tmp_path)
    assert lakes == {"erie": encode_wave_file(WAVES)}


def test_lake_waves_that_are_too_old_go_away(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    set_up(monkeypatch, {"erie": lake_file(int(time.time()) - 49 * 3600)}, newest=None)
    status, lakes = run(tmp_path)
    assert lakes == {}
    assert status["lake_waves"]["newest_data_unix_s"] is None
