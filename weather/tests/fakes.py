"""Small GRIB messages and a bucket that lives in memory, so the tests run offline."""

import re
from collections.abc import Mapping
from datetime import datetime

import eccodes
import numpy as np
from numpy.typing import ArrayLike

from weather_router_wind.download import MissingFileError
from weather_router_wind.noaa_grib import HRRR

# A coarse globe laid out like ECMWF's files: from 90 N going south, from 180 E going east.
GLOBE_ROWS, GLOBE_COLUMNS = 19, 36
GLOBE_KEYS: dict[str, object] = {
    "gridType": "regular_ll",
    "Ni": GLOBE_COLUMNS,
    "Nj": GLOBE_ROWS,
    "latitudeOfFirstGridPointInDegrees": 90,
    "longitudeOfFirstGridPointInDegrees": 180,
    "latitudeOfLastGridPointInDegrees": -90,
    "longitudeOfLastGridPointInDegrees": 170,
    "iDirectionIncrementInDegrees": 10,
    "jDirectionIncrementInDegrees": 10,
    "jScansPositively": 0,
    "uvRelativeToGrid": 0,
}
# A small piece of map with HRRR's projection.
LAMBERT_ROWS, LAMBERT_COLUMNS = 20, 30
LAMBERT_KEYS: dict[str, object] = {
    "gridType": "lambert",
    "shapeOfTheEarth": 6,
    "Nx": LAMBERT_COLUMNS,
    "Ny": LAMBERT_ROWS,
    "LaDInDegrees": 38.5,
    "Latin1InDegrees": 38.5,
    "Latin2InDegrees": 38.5,
    "LoVInDegrees": 262.5,
    "DxInMetres": 3000,
    "DyInMetres": 3000,
    "latitudeOfFirstGridPointInDegrees": 42,
    "longitudeOfFirstGridPointInDegrees": 272,
    "jScansPositively": 1,
    "uvRelativeToGrid": 1,
}
MISSING_VALUE = 9999


def grib_message(
    name: str, run_time: datetime, hour: int, grid: Mapping[str, object], values: ArrayLike
) -> bytes:
    """Encode one field. NaN becomes a missing value."""
    handle = eccodes.codes_grib_new_from_samples("GRIB2")
    try:
        for key, value in grid.items():
            eccodes.codes_set(handle, key, value)
        eccodes.codes_set(handle, "shortName", name)
        eccodes.codes_set(handle, "dataDate", int(f"{run_time:%Y%m%d}"))
        eccodes.codes_set(handle, "dataTime", int(f"{run_time:%H%M}"))
        eccodes.codes_set(handle, "endStep", hour)
        eccodes.codes_set(handle, "bitsPerValue", 16)
        eccodes.codes_set(handle, "bitmapPresent", 1)
        eccodes.codes_set(handle, "missingValue", MISSING_VALUE)
        flat = np.asarray(values, dtype=np.float64).ravel()
        eccodes.codes_set_values(handle, np.where(np.isnan(flat), MISSING_VALUE, flat))
        message: bytes = eccodes.codes_get_message(handle)
        return message
    finally:
        eccodes.codes_release(handle)


class FakeBucket:
    """Stands in for download._get: answers file, byte range and listing requests."""

    def __init__(self, bucket_url: str) -> None:
        self.bucket_url = bucket_url
        self.files: dict[str, bytes] = {}

    def get(self, url: str, headers: Mapping[str, str]) -> tuple[int, bytes]:
        name = url.removeprefix(f"{self.bucket_url}/")
        if name.startswith("?prefix="):
            return 200, self._listing(name.removeprefix("?prefix=").replace("%2F", "/"))
        if name not in self.files:
            raise MissingFileError(f"{url} answered 404 Not Found.")
        content = self.files[name]
        if "Range" not in headers:
            return 200, content
        match = re.fullmatch(r"bytes=(\d+)-(\d*)", headers["Range"])
        assert match
        end = int(match[2]) + 1 if match[2] else len(content)
        return 206, content[int(match[1]) : end]

    def _listing(self, prefix: str) -> bytes:
        keys = "".join(
            f"<Contents><Key>{name}</Key></Contents>"
            for name in self.files
            if name.startswith(prefix)
        )
        return (
            '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">'
            f"<IsTruncated>false</IsTruncated>{keys}</ListBucketResult>"
        ).encode()


def add_hrrr_hour(bucket: FakeBucket, run_time: datetime, hour: int, names: list[str]) -> None:
    """Add a file with wind u of 1 m/s, v of 2 and gust of 3, plus 1 for each forecast hour."""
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
        index.append(
            f"{number}:{len(content)}:d={run_time:%Y%m%d%H}:{index_names[name]}:{forecast_time}:"
        )
        content += grib_message(name, run_time, hour, LAMBERT_KEYS, values)
    bucket.files[HRRR.data_file(run_time, hour)] = content
    bucket.files[HRRR.index_file(run_time, hour)] = "\n".join(index).encode()
