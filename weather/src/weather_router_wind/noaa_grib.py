"""HRRR and RRFS files from NOAA. Each file has a text index with one line per field."""

from datetime import datetime

from weather_router_wind.download import ByteRange
from weather_router_wind.model import Model, WindRanges


def find_wind(index_text: str, forecast_hour: int) -> WindRanges:
    """Find 10 m wind and surface gust by name and level, since line numbers change every hour."""
    lines = [line.split(":") for line in index_text.splitlines()]
    return WindRanges(
        wind_u=_find_field(lines, "UGRD", "10 m above ground", forecast_hour),
        wind_v=_find_field(lines, "VGRD", "10 m above ground", forecast_hour),
        gust=_find_field(lines, "GUST", "surface", forecast_hour),
    )


def _find_field(lines: list[list[str]], name: str, level: str, forecast_hour: int) -> ByteRange:
    """An index line reads number:first byte:run:name:level:forecast time:"""
    forecast_time = "anl" if forecast_hour == 0 else f"{forecast_hour} hour fcst"
    wanted = [name, level, forecast_time]
    first_bytes = [int(line[1]) for line in lines if line[3:6] == wanted]
    if len(first_bytes) != 1:
        raise ValueError(
            f"The index lists {name} at {level}, {forecast_time}, "
            f"{len(first_bytes)} times instead of once."
        )
    first_byte = first_bytes[0]
    later_fields = [int(line[1]) for line in lines if int(line[1]) > first_byte]
    return ByteRange(first_byte, min(later_fields) - 1 if later_fields else None)


def _hrrr_hours(run_time: datetime) -> tuple[int, ...]:
    last_hour = 48 if run_time.hour % 6 == 0 else 18
    return tuple(range(last_hour + 1))


def _rrfs_hours(run_time: datetime) -> tuple[int, ...]:
    if run_time.hour % 6 == 0:
        return tuple(range(84 + 1))
    # Runs at 03, 09, 15 and 21 UTC are short, and the other hours have no hourly files.
    return tuple(range(18 + 1)) if run_time.hour % 3 == 0 else ()


def _rrfs_13_km_hours(run_time: datetime) -> tuple[int, ...]:
    return tuple(range(84 + 1)) if run_time.hour % 6 == 0 else ()


_GUST_NAMES = frozenset({"gust"})
_HRRR_FILE = "hrrr.{run:%Y%m%d}/conus/hrrr.t{run:%H}z.wrfsfcf{hour:02d}.grib2"
_RRFS_FILE = "rrfs.{run:%Y%m%d}/{run:%H}/rrfs.t{run:%H}z.2dfld.3km.f{hour:03d}.conus.grib2"
_RRFS_13_KM_FILE = "rrfs.{run:%Y%m%d}/{run:%H}/rrfs.t{run:%H}z.2dfld.13km.f{hour:03d}.na.grib2"
_RRFS_BUCKET = "https://noaa-rrfs-ops-pds.s3.amazonaws.com"

HRRR = Model(
    name="HRRR",
    bucket_url="https://noaa-hrrr-bdp-pds.s3.amazonaws.com",
    data_name=_HRRR_FILE,
    index_name=_HRRR_FILE + ".idx",
    forecast_hours=_hrrr_hours,
    find_wind=find_wind,
    gust_names=_GUST_NAMES,
)
RRFS = Model(
    name="RRFS",
    bucket_url=_RRFS_BUCKET,
    data_name=_RRFS_FILE,
    index_name=_RRFS_FILE + ".idx",
    forecast_hours=_rrfs_hours,
    find_wind=find_wind,
    gust_names=_GUST_NAMES,
)
RRFS_13_KM = Model(
    name="RRFS 13 km",
    bucket_url=_RRFS_BUCKET,
    data_name=_RRFS_13_KM_FILE,
    index_name=_RRFS_13_KM_FILE + ".idx",
    forecast_hours=_rrfs_13_km_hours,
    find_wind=find_wind,
    gust_names=_GUST_NAMES,
)
