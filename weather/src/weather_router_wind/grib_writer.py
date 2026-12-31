"""Writes wind as a GRIB file, so that other sailing programs can open it."""

from collections.abc import Iterator
from datetime import datetime

import eccodes
import numpy as np

from weather_router_wind.wind_file import FloatArray

# About 0.01 m/s. The wind files have the same.
DECIMALS = 2
WIND_NAMES = ("10u", "10v")


def encode_wind_grib(
    run_time: datetime,
    hours: range,
    lat_deg: FloatArray,
    lon_deg: FloatArray,
    wind_u_m_per_s: FloatArray,
    wind_v_m_per_s: FloatArray,
) -> bytes:
    """The wind blows to the east with u and to the north with v. Both are time, row, column.

    Rows and columns have to be evenly spaced, with the south and the west first.
    """
    messages = []
    for index, hour in enumerate(hours):
        for name, values in zip(WIND_NAMES, (wind_u_m_per_s, wind_v_m_per_s), strict=True):
            settings = _settings(name, run_time, hour, lat_deg, lon_deg)
            messages.append(_encode(dict(settings), values[index]))
    return b"".join(messages)


def _settings(
    name: str, run_time: datetime, hour: int, lat_deg: FloatArray, lon_deg: FloatArray
) -> Iterator[tuple[str, str | int | float]]:
    yield "dataDate", int(f"{run_time:%Y%m%d}")
    yield "dataTime", int(f"{run_time:%H%M}")
    yield "stepUnits", "h"
    yield "step", hour
    yield "Ni", len(lon_deg)
    yield "Nj", len(lat_deg)
    yield "latitudeOfFirstGridPointInDegrees", float(lat_deg[0])
    yield "latitudeOfLastGridPointInDegrees", float(lat_deg[-1])
    # GRIB counts longitudes from 0 to 360.
    yield "longitudeOfFirstGridPointInDegrees", float(lon_deg[0] % 360)
    yield "longitudeOfLastGridPointInDegrees", float(lon_deg[-1] % 360)
    yield "iDirectionIncrementInDegrees", float(lon_deg[1] - lon_deg[0])
    yield "jDirectionIncrementInDegrees", float(lat_deg[1] - lat_deg[0])
    yield "jScansPositively", 1
    yield "shortName", name
    yield "decimalPrecision", DECIMALS


def _encode(settings: dict[str, str | int | float], values: FloatArray) -> bytes:
    handle = eccodes.codes_grib_new_from_samples("regular_ll_sfc_grib2")
    try:
        for key, value in settings.items():
            eccodes.codes_set(handle, key, value)
        missing = eccodes.codes_get(handle, "missingValue")
        eccodes.codes_set(handle, "bitmapPresent", 1)
        eccodes.codes_set_values(handle, np.where(np.isnan(values), missing, values).ravel())
        message: bytes = eccodes.codes_get_message(handle)
        return message
    finally:
        eccodes.codes_release(handle)
