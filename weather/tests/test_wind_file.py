import dataclasses
import gzip
import json
import struct

import numpy as np
import pytest

from weather_router_wind.wind_file import Crop, LatLonGrid, WindForecast, encode_wind_file

FORECAST = WindForecast(
    model="ECMWF",
    source="https://example.org/run/",
    run_time_unix_s=1798632000,
    model_last_time_unix_s=1799928000,
    valid_times_unix_s=[1798632000, 1798642800],
    wind_axes="true_north",
    grid=LatLonGrid(
        first_lat_deg=90,
        lat_step_deg=-0.25,
        first_lon_deg=-180,
        lon_step_deg=0.25,
        model_rows=721,
        model_columns=1440,
        wraps=True,
    ),
    crop=Crop(first_row=172, first_column=363, rows=2, columns=2),
    wind_u_m_per_s=np.array([[[1.0, 2.0], [3.0, 4.0]], [[5.0, 6.0], [7.0, 8.0]]]),
    wind_v_m_per_s=np.array([[[-1.0, -2.0], [-3.0, -4.0]], [[-5.0, -6.0], [-7.0, -8.0]]]),
    gust_m_per_s=np.array([[[np.nan] * 2] * 2, [[7.004, 7.006], [327.67, 0.0]]]),
)

ONE_HOUR_LOST = np.stack([np.ones((2, 2)), np.full((2, 2), np.nan)])


def test_layout_matches_the_format_document() -> None:
    file_bytes = encode_wind_file(FORECAST)
    assert file_bytes[:5] == b"WIND\x01"
    content = gzip.decompress(file_bytes[5:])
    (header_length,) = struct.unpack("<I", content[:4])
    assert json.loads(content[4 : 4 + header_length]) == {
        "model": "ECMWF",
        "source": "https://example.org/run/",
        "run_time_unix_s": 1798632000,
        "model_last_time_unix_s": 1799928000,
        "valid_times_unix_s": [1798632000, 1798642800],
        "wind_axes": "true_north",
        "grid": {
            "kind": "lat_lon",
            "first_lat_deg": 90,
            "lat_step_deg": -0.25,
            "first_lon_deg": -180,
            "lon_step_deg": 0.25,
            "model_rows": 721,
            "model_columns": 1440,
            "wraps": True,
            "crop": {"first_row": 172, "first_column": 363, "rows": 2, "columns": 2},
        },
        "variables": [
            {"name": "wind_u", "units": "m/s", "scale": 0.01, "offset": 0},
            {"name": "wind_v", "units": "m/s", "scale": 0.01, "offset": 0},
            {"name": "gust", "units": "m/s", "scale": 0.01, "offset": 0},
        ],
    }
    wind_u = (100, 200, 300, 400, 500, 600, 700, 800)
    wind_v = (-100, -200, -300, -400, -500, -600, -700, -800)
    gust = (-32768, -32768, -32768, -32768, 700, 701, 32767, 0)
    assert content[4 + header_length :] == struct.pack("<24h", *wind_u, *wind_v, *gust)


def test_same_forecast_gives_same_bytes() -> None:
    file_bytes = encode_wind_file(FORECAST)
    assert encode_wind_file(FORECAST) == file_bytes
    gzip_time = file_bytes[5 + 4 : 5 + 8]
    assert gzip_time == bytes(4)


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"valid_times_unix_s": [1798642800, 1798642800]}, "times must rise"),
        ({"valid_times_unix_s": [1798632000]}, "wind_u has shape"),
        ({"gust_m_per_s": np.zeros((2, 3, 1))}, "gust has shape"),
        ({"wind_v_m_per_s": np.full((2, 2, 2), -327.68)}, "wind_v has a value of -327.68 m/s"),
        ({"wind_u_m_per_s": np.full((2, 2, 2), np.inf)}, "wind_u has a value of inf"),
        ({"crop": Crop(first_row=720, first_column=0, rows=2, columns=2)}, "does not fit"),
        ({"wind_u_m_per_s": ONE_HOUR_LOST}, "missing for part of the time"),
    ],
)
def test_bad_input_is_refused(change: dict[str, object], message: str) -> None:
    with pytest.raises(ValueError, match=message):
        encode_wind_file(dataclasses.replace(FORECAST, **change))  # type: ignore[arg-type]
