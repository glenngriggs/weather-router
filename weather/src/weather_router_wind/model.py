"""What the readers and the run finder need to know about a weather model."""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime

from weather_router_wind.download import ByteRange
from weather_router_wind.wind_file import ModelName


@dataclass(frozen=True)
class WindRanges:
    """Where the wind of one forecast hour sits in its file. The gust can be missing."""

    wind_u: ByteRange
    wind_v: ByteRange
    gust: ByteRange | None


@dataclass(frozen=True)
class Model:
    """File names are templates that take the run time and the forecast hour.

    The gust names are the ones ecCodes uses.
    """

    name: ModelName
    bucket_url: str
    data_name: str
    index_name: str
    forecast_hours: Callable[[datetime], tuple[int, ...]]
    find_wind: Callable[[str, int], WindRanges]
    gust_names: frozenset[str]

    def data_file(self, run_time: datetime, forecast_hour: int) -> str:
        return self.data_name.format(run=run_time, hour=forecast_hour)

    def file_prefix(self, run_time: datetime) -> str:
        """Return the start that the file names of all forecast hours share."""
        return self.data_name.partition("{hour")[0].format(run=run_time)

    def index_file(self, run_time: datetime, forecast_hour: int) -> str:
        return self.index_name.format(run=run_time, hour=forecast_hour)
