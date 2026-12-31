from datetime import UTC, datetime, timedelta

import numpy as np
import pytest
from fakes import FakeBucket, add_hrrr_hour

from weather_router_wind import download
from weather_router_wind.box import Box
from weather_router_wind.download import MissingFileError
from weather_router_wind.noaa_grib import HRRR
from weather_router_wind.past import fetch_past_wind

FIRST_HOUR = datetime(2015, 7, 18, 23, tzinfo=UTC)
ONE_HOUR = timedelta(hours=1)
CHICAGO = Box(42.2, -87.7, 42.3, -87.6)
NAMES = ["gust", "10u", "10v"]


@pytest.fixture
def bucket(monkeypatch: pytest.MonkeyPatch) -> FakeBucket:
    bucket = FakeBucket(HRRR.bucket_url)
    monkeypatch.setattr(download, "_get", bucket.get)
    return bucket


def test_every_hour_comes_from_its_own_run(bucket: FakeBucket) -> None:
    for hours_later in range(3):
        add_hrrr_hour(bucket, FIRST_HOUR + hours_later * ONE_HOUR, 0, NAMES)

    past = fetch_past_wind(FIRST_HOUR, FIRST_HOUR + 2 * ONE_HOUR, CHICAGO)

    first_time = int(FIRST_HOUR.timestamp())
    assert past.wind.valid_times_unix_s == [first_time, first_time + 3600, first_time + 7200]
    assert past.wind.run_time_unix_s == first_time
    assert past.wind.model_last_time_unix_s == first_time + 7200
    assert past.hours_ahead == {}
    np.testing.assert_allclose(past.wind.wind_u_m_per_s[:, 0, 0], [1, 1, 1])
    np.testing.assert_allclose(past.wind.gust_m_per_s[:, 0, 0], [3, 3, 3])


def test_missing_run_is_filled_from_the_run_before(bucket: FakeBucket) -> None:
    add_hrrr_hour(bucket, FIRST_HOUR, 0, NAMES)
    add_hrrr_hour(bucket, FIRST_HOUR, 1, NAMES)

    past = fetch_past_wind(FIRST_HOUR, FIRST_HOUR + ONE_HOUR, CHICAGO)

    assert past.hours_ahead == {FIRST_HOUR + ONE_HOUR: 1}
    # The fake forecast for one hour ahead is 1 m/s stronger than the analysis.
    np.testing.assert_allclose(past.wind.wind_u_m_per_s[:, 0, 0], [1, 2])


def test_two_missing_runs_in_a_row_are_filled_from_the_last_one(bucket: FakeBucket) -> None:
    for hour in range(3):
        add_hrrr_hour(bucket, FIRST_HOUR, hour, NAMES)

    past = fetch_past_wind(FIRST_HOUR, FIRST_HOUR + 2 * ONE_HOUR, CHICAGO)

    assert past.hours_ahead == {FIRST_HOUR + ONE_HOUR: 1, FIRST_HOUR + 2 * ONE_HOUR: 2}


def test_long_gap_is_an_error(bucket: FakeBucket) -> None:
    for hour in range(5):
        add_hrrr_hour(bucket, FIRST_HOUR, hour, NAMES)
    with pytest.raises(MissingFileError, match=r"t00z\.wrfsfcf03"):
        fetch_past_wind(FIRST_HOUR, FIRST_HOUR + 4 * ONE_HOUR, CHICAGO)


def test_hours_in_the_wrong_order_are_refused() -> None:
    with pytest.raises(ValueError, match="is before the first one"):
        fetch_past_wind(FIRST_HOUR, FIRST_HOUR - ONE_HOUR, CHICAGO)
