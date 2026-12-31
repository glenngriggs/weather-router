import json

import pytest

from weather_router_wind import ecmwf_open_data, noaa_grib
from weather_router_wind.download import ByteRange

GUST = "GUST:surface"
WIND_U = "UGRD:10 m above ground"
WIND_V = "VGRD:10 m above ground"
HIGH_WIND_U = "UGRD:610 m above mean sea level"


def noaa_index(fields: list[str], forecast_time: str) -> str:
    return "\n".join(
        f"{number}:{number * 100}:d=2026123012:{field}:{forecast_time}:"
        for number, field in enumerate(fields, start=1)
    )


def test_noaa_fields_are_found_by_name_in_any_order() -> None:
    ranges = noaa_grib.find_wind(noaa_index([GUST, HIGH_WIND_U, WIND_U, WIND_V], "anl"), 0)
    assert (ranges.gust, ranges.wind_u) == (ByteRange(100, 199), ByteRange(300, 399))
    # Nothing follows the last field, so it runs to the end of the file.
    assert ranges.wind_v == ByteRange(400, None)

    ranges = noaa_grib.find_wind(noaa_index([WIND_V, WIND_U, HIGH_WIND_U, GUST], "6 hour fcst"), 6)
    assert (ranges.wind_v, ranges.wind_u) == (ByteRange(100, 199), ByteRange(200, 299))
    assert ranges.gust == ByteRange(400, None)


def test_noaa_index_without_a_field_is_refused() -> None:
    with pytest.raises(ValueError, match="lists GUST at surface, 6 hour fcst, 0 times"):
        noaa_grib.find_wind(noaa_index([WIND_U, WIND_V], "6 hour fcst"), 6)


def ecmwf_index(gust_name: str, step: int) -> str:
    records = [
        {"param": name, "levtype": level_type, "step": str(step), "_offset": offset, "_length": 50}
        for name, level_type, offset in [
            (gust_name, "sfc", 0),
            ("10v", "sfc", 50),
            ("u", "pl", 100),
            ("10u", "sfc", 150),
        ]
    ]
    return "\n".join(json.dumps(record) for record in records)


@pytest.mark.parametrize(("gust_name", "step"), [("10fg", 90), ("10fg3", 93), ("10fg", 150)])
def test_ecmwf_gust_is_found_under_each_name(gust_name: str, step: int) -> None:
    ranges = ecmwf_open_data.find_wind(ecmwf_index(gust_name, step), step)
    assert ranges.gust == ByteRange(0, 49)
    assert ranges.wind_v == ByteRange(50, 99)
    assert ranges.wind_u == ByteRange(150, 199)


def test_ecmwf_index_with_an_unknown_gust_name_is_refused() -> None:
    with pytest.raises(ValueError, match="10fg3"):
        ecmwf_open_data.find_wind(ecmwf_index("gust", 6), 6)
