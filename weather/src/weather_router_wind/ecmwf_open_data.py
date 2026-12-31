"""ECMWF open data from the Google copy. Each file has an index with one JSON record per line."""

import json
from datetime import datetime

from weather_router_wind.download import ByteRange
from weather_router_wind.model import Model, WindRanges

# The name changes with the period of the maximum: 10fg3 from hour 93 to 144, 10fg elsewhere.
# Up to hour 90 the gust covers only the last hour of each 3 hour step.
GUST_NAMES = frozenset({"10fg", "10fg3"})
# What ecCodes calls the same gust inside some older files. The index still says 10fg.
OLDER_GUST_NAME = "max_i10fg"


def find_wind(index_text: str, forecast_hour: int) -> WindRanges:
    records = [json.loads(line) for line in index_text.splitlines()]
    ranges = {
        record["param"]: ByteRange(record["_offset"], record["_offset"] + record["_length"] - 1)
        for record in records
        if record["levtype"] == "sfc" and record["step"] == str(forecast_hour)
    }
    return WindRanges(
        wind_u=_only_range(ranges, frozenset({"10u"})),
        wind_v=_only_range(ranges, frozenset({"10v"})),
        # At hour 0 the file holds a gust of exactly 0 everywhere, which is not a forecast.
        gust=None if forecast_hour == 0 else _only_range(ranges, GUST_NAMES),
    )


def _only_range(ranges: dict[str, ByteRange], names: frozenset[str]) -> ByteRange:
    found = sorted(names & ranges.keys())
    if len(found) != 1:
        raise ValueError(f"The index should list one of {sorted(names)}, but it has {found}.")
    return ranges[found[0]]


def _forecast_hours(run_time: datetime) -> tuple[int, ...]:
    if run_time.hour % 6 != 0:
        return ()
    three_hourly = tuple(range(0, 144 + 1, 3))
    # Only the runs at 00 and 12 UTC go on after 144 hours.
    return three_hourly + tuple(range(150, 360 + 1, 6)) if run_time.hour % 12 == 0 else three_hourly


_FILE = "{run:%Y%m%d}/{run:%H}z/ifs/0p25/oper/{run:%Y%m%d%H}0000-{hour}h-oper-fc"

ECMWF_0_25_DEG = Model(
    name="ECMWF",
    bucket_url="https://storage.googleapis.com/ecmwf-open-data",
    data_name=_FILE + ".grib2",
    index_name=_FILE + ".index",
    forecast_hours=_forecast_hours,
    find_wind=find_wind,
    gust_names=GUST_NAMES | {OLDER_GUST_NAME},
)
