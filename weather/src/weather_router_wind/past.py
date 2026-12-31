"""Past wind from the HRRR archive, for testing the router on races that were sailed.

Hour 0 of a run is the state the model starts from, right after measured wind has been
worked in. That makes it the best guess of the real wind, so every hour comes from its own run.
"""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta

from weather_router_wind.box import Box
from weather_router_wind.download import MissingFileError
from weather_router_wind.fetch import (
    PARALLEL_DOWNLOADS,
    HourMessages,
    crop_hours,
    download_hour,
)
from weather_router_wind.noaa_grib import HRRR
from weather_router_wind.wind_file import WindForecast

ONE_HOUR = timedelta(hours=1)
# The old archive misses single runs, and now and then two in a row.
MOST_HOURS_AHEAD = 3


@dataclass(frozen=True)
class PastWind:
    """The wind, and for hours whose own run is missing, how many hours older the used run is."""

    wind: WindForecast
    hours_ahead: dict[datetime, int]


def fetch_past_wind(first_hour: datetime, last_hour: datetime, box: Box) -> PastWind:
    if last_hour < first_hour:
        raise ValueError(f"The last hour, {last_hour}, is before the first one, {first_hour}.")
    hours_ahead: dict[datetime, int] = {}

    def download_past_hour(valid_time: datetime) -> HourMessages:
        ahead = 0
        while True:
            try:
                hour = download_hour(HRRR, valid_time - ahead * ONE_HOUR, ahead)
            except MissingFileError:
                if ahead == MOST_HOURS_AHEAD:
                    raise
                ahead += 1
                continue
            if ahead > 0:
                hours_ahead[valid_time] = ahead
            return hour

    count = (last_hour - first_hour) // ONE_HOUR + 1
    with ThreadPoolExecutor(PARALLEL_DOWNLOADS) as pool:
        hours = pool.map(download_past_hour, [first_hour + i * ONE_HOUR for i in range(count)])
        wind = crop_hours(HRRR, hours, box, last_hour, f"{HRRR.bucket_url}/")
    return PastWind(wind, dict(sorted(hours_ahead.items())))
