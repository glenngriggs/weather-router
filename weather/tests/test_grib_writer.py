from datetime import UTC, datetime, timedelta

import numpy as np

from weather_router_wind.grib import decode_field, split_messages
from weather_router_wind.grib_writer import encode_wind_grib
from weather_router_wind.wind_file import LatLonGrid

RUN_TIME = datetime(2026, 12, 20, 12, tzinfo=UTC)


def test_our_own_reader_gets_the_same_wind_back() -> None:
    lat_deg, lon_deg = np.array([15.25, 15.5, 15.75]), np.array([-64.0, -63.75])
    # A different value for every hour, row and column, and one that is missing.
    wind_u = np.arange(12.0).reshape(2, 3, 2)
    wind_u[1, 2, 1] = np.nan

    content = encode_wind_grib(RUN_TIME, range(5, 7), lat_deg, lon_deg, wind_u, -wind_u)

    fields = [decode_field(message) for message in split_messages(content)]
    assert [field.name for field in fields] == ["10u", "10v", "10u", "10v"]
    assert [field.valid_time - RUN_TIME for field in fields[::2]] == [
        timedelta(hours=5),
        timedelta(hours=6),
    ]
    first = fields[0]
    assert first.run_time == RUN_TIME
    assert first.wind_axes == "true_north"
    assert isinstance(first.grid, LatLonGrid)
    assert (first.grid.first_lat_deg, first.grid.lat_step_deg) == (15.25, 0.25)
    assert first.grid.first_lon_deg % 360 == 296
    np.testing.assert_allclose(first.values, wind_u[0], atol=0.005)
    np.testing.assert_allclose(fields[3].values, -wind_u[1], atol=0.005)
