import dataclasses
import gzip
import struct

import numpy as np
import pytest
from numpy.typing import NDArray

from weather_router_wind.correction import (
    CORRECTIONS,
    Correction,
    Corrections,
    Region,
    correct_wind_file,
    read_corrections,
)
from weather_router_wind.wind_file import Crop, LambertGrid, WindForecast, encode_wind_file

HOUR_S = 3600
RUN_TIME = 1_750_000_000
# Rows 700 to 701 and columns 1100 to 1101 of HRRR are near 44 N 88 W, by Green Bay.
FORECAST = WindForecast(
    model="HRRR",
    source="https://example.org/",
    run_time_unix_s=RUN_TIME,
    model_last_time_unix_s=RUN_TIME + 48 * HOUR_S,
    valid_times_unix_s=[RUN_TIME, RUN_TIME + 12 * HOUR_S],
    wind_axes="grid",
    grid=LambertGrid(
        earth_radius_m=6371229,
        tangent_lat_deg=38.5,
        central_lon_deg=-97.5,
        first_lat_deg=21.138123,
        first_lon_deg=-122.719528,
        step_m=3000,
        model_rows=1059,
        model_columns=1799,
    ),
    crop=Crop(first_row=700, first_column=1100, rows=2, columns=2),
    wind_u_m_per_s=np.full((2, 2, 2), 0.0),
    # A wind that blows up the grid.
    wind_v_m_per_s=np.full((2, 2, 2), 10.0),
    gust_m_per_s=np.full((2, 2, 2), 12.0),
)
LAKES = Region("lakes", south=40, west=-95, north=50, east=-75)
TURN = Correction("lakes", "v2", 12, 48, speed_factor=1.1, turn_deg=90)
RULES = Corrections("HRRR", [(0, "v1"), (RUN_TIME, "v2")], [LAKES], [TURN])


def _values(content: bytes) -> NDArray[np.int16]:
    unpacked = gzip.decompress(content[5:])
    (length,) = struct.unpack("<I", unpacked[:4])
    return np.frombuffer(unpacked[4 + length :], dtype="<i2").reshape(3, 2, 2, 2)


def test_only_the_hours_of_a_correction_are_turned_and_scaled() -> None:
    raw = encode_wind_file(FORECAST)
    corrected = _values(correct_wind_file(raw, RULES, is_past=False))
    assert (corrected[:, 0] == _values(raw)[:, 0]).all()
    # A quarter turn clockwise: what blew up the grid now blows along the rows.
    assert (corrected[0, 1] == 1100).all()
    assert (corrected[1, 1] == 0).all()
    assert (corrected[2, 1] == 1200).all()


def test_past_wind_counts_as_hour_0_of_its_own_run() -> None:
    raw = encode_wind_file(FORECAST)
    assert correct_wind_file(raw, RULES, is_past=True) == raw
    at_hour_0 = dataclasses.replace(TURN, first_hour_ahead=0, last_hour_ahead=0)
    rules = dataclasses.replace(RULES, corrections=[at_hour_0])
    corrected = _values(correct_wind_file(raw, rules, is_past=True))
    assert (corrected[0] == 1100).all()


def test_other_regions_and_versions_stay_raw() -> None:
    raw = encode_wind_file(FORECAST)
    elsewhere = dataclasses.replace(RULES, regions=[dataclasses.replace(LAKES, north=41)])
    older = dataclasses.replace(RULES, versions=[(0, "v1")])
    for rules in (elsewhere, older):
        assert correct_wind_file(raw, rules, is_past=False) == raw


def test_a_point_without_wind_stays_without_wind() -> None:
    missing = FORECAST.wind_u_m_per_s.copy()
    missing[:, 0, 0] = np.nan
    forecast = dataclasses.replace(FORECAST, wind_u_m_per_s=missing, wind_v_m_per_s=missing + 10)
    raw = encode_wind_file(forecast)
    corrected = _values(correct_wind_file(raw, RULES, is_past=False))
    assert (corrected[:2, :, 0, 0] == _values(raw)[:2, :, 0, 0]).all()


def test_wind_of_another_model_is_refused() -> None:
    raw = encode_wind_file(dataclasses.replace(FORECAST, model="ECMWF"))
    with pytest.raises(ValueError, match="ECMWF"):
        correct_wind_file(raw, RULES, is_past=False)


def test_wind_is_never_corrected_twice() -> None:
    corrected = correct_wind_file(encode_wind_file(FORECAST), RULES, is_past=False)
    with pytest.raises(ValueError, match="HRRR, corrected"):
        correct_wind_file(corrected, RULES, is_past=False)


def test_the_kept_corrections_name_known_regions() -> None:
    known = read_corrections(CORRECTIONS / "hrrr.json")
    assert {c.region for c in known.corrections} <= {region.name for region in known.regions}
