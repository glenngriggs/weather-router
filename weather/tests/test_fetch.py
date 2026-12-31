import json
from datetime import UTC, datetime

import numpy as np
import pytest
from fakes import (
    GLOBE_COLUMNS,
    GLOBE_KEYS,
    GLOBE_ROWS,
    LAMBERT_COLUMNS,
    LAMBERT_KEYS,
    LAMBERT_ROWS,
    FakeBucket,
    grib_message,
)

from weather_router_wind import download
from weather_router_wind.box import Box
from weather_router_wind.ecmwf_open_data import ECMWF_0_25_DEG
from weather_router_wind.fetch import fetch_wind
from weather_router_wind.noaa_grib import HRRR
from weather_router_wind.wind_file import FloatArray

RUN_TIME = datetime(2026, 12, 30, 12, tzinfo=UTC)
RUN_TIME_UNIX_S = 1798632000
FIJI = Box(-20, 175, -10, -175)


def globe_values(hour: int) -> FloatArray:
    """Give every column its own value, so a shifted crop shows up."""
    return np.tile(np.arange(GLOBE_COLUMNS) + hour / 10, (GLOBE_ROWS, 1))


def add_ecmwf_hour(bucket: FakeBucket, hour: int, gust: FloatArray) -> None:
    content, index = b"", []
    fields = {"10fg": gust, "10v": -globe_values(hour), "10u": globe_values(hour)}
    for name, values in fields.items():
        message = grib_message(name, RUN_TIME, hour, GLOBE_KEYS, values)
        record = {"param": name, "levtype": "sfc", "step": str(hour)}
        index.append(json.dumps(record | {"_offset": len(content), "_length": len(message)}))
        content += message
    bucket.files[ECMWF_0_25_DEG.data_file(RUN_TIME, hour)] = content
    bucket.files[ECMWF_0_25_DEG.index_file(RUN_TIME, hour)] = "\n".join(index).encode()


def test_ecmwf_across_the_date_line_with_a_false_gust_at_hour_0(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bucket = FakeBucket(ECMWF_0_25_DEG.bucket_url)
    monkeypatch.setattr(download, "_get", bucket.get)
    add_ecmwf_hour(bucket, 0, gust=np.zeros((GLOBE_ROWS, GLOBE_COLUMNS)))
    add_ecmwf_hour(bucket, 3, gust=globe_values(3) + 5)

    # Two hours ahead needs the file for hour 3, since ECMWF has a file every 3 hours.
    forecast = fetch_wind(ECMWF_0_25_DEG, RUN_TIME, 2, FIJI)

    assert forecast.valid_times_unix_s == [RUN_TIME_UNIX_S, RUN_TIME_UNIX_S + 3 * 3600]
    assert forecast.wind_axes == "true_north"
    # The box and its margin hold 150 E to 150 W. Column 35 is 170 E and column 0 is 180.
    columns = np.array([33, 34, 35, 0, 1, 2, 3])
    assert (forecast.crop.first_column, forecast.crop.columns) == (33, len(columns))
    np.testing.assert_allclose(forecast.wind_u_m_per_s[1, 0], columns + 0.3, atol=0.001)
    np.testing.assert_allclose(forecast.wind_v_m_per_s[1, 0], -columns - 0.3, atol=0.001)
    assert np.isnan(forecast.gust_m_per_s[0]).all()
    np.testing.assert_allclose(forecast.gust_m_per_s[1, 0], columns + 5.3, atol=0.001)


def add_hrrr_hour(bucket: FakeBucket, hour: int, names: list[str]) -> None:
    index_names = {
        "10u": "UGRD:10 m above ground",
        "10v": "VGRD:10 m above ground",
        "gust": "GUST:surface",
    }
    speeds = {"10u": 1.0, "10v": 2.0, "gust": 3.0}
    forecast_time = "anl" if hour == 0 else f"{hour} hour fcst"
    content, index = b"", []
    for number, name in enumerate(names, start=1):
        values = np.full((LAMBERT_ROWS, LAMBERT_COLUMNS), speeds[name] + hour)
        index.append(f"{number}:{len(content)}:d=2026123012:{index_names[name]}:{forecast_time}:")
        content += grib_message(name, RUN_TIME, hour, LAMBERT_KEYS, values)
    bucket.files[HRRR.data_file(RUN_TIME, hour)] = content
    bucket.files[HRRR.index_file(RUN_TIME, hour)] = "\n".join(index).encode()


def test_hrrr_wind_stays_on_the_model_grid(monkeypatch: pytest.MonkeyPatch) -> None:
    bucket = FakeBucket(HRRR.bucket_url)
    monkeypatch.setattr(download, "_get", bucket.get)
    add_hrrr_hour(bucket, 0, ["gust", "10u", "10v"])
    add_hrrr_hour(bucket, 1, ["10v", "gust", "10u"])

    forecast = fetch_wind(HRRR, RUN_TIME, 1, Box(42.2, -87.7, 42.3, -87.6))

    assert forecast.wind_axes == "grid"
    np.testing.assert_allclose(forecast.wind_u_m_per_s[:, 0, 0], [1, 2])
    np.testing.assert_allclose(forecast.wind_v_m_per_s[:, 0, 0], [2, 3])
    np.testing.assert_allclose(forecast.gust_m_per_s[:, 0, 0], [3, 4])


def test_hour_the_run_does_not_have_is_refused() -> None:
    with pytest.raises(ValueError, match="run from 13:00 UTC has hours 0 to 18, not 24"):
        fetch_wind(HRRR, RUN_TIME.replace(hour=13), 24, FIJI)
