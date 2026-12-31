"""Downloads the wind of one model run and crops it to a box."""

from bisect import bisect_left
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta
from itertools import chain

import numpy as np

from weather_router_wind import download
from weather_router_wind.box import Box, crop_to_box, cut
from weather_router_wind.grib import Field, decode_coordinates, decode_field
from weather_router_wind.model import Model
from weather_router_wind.wind_file import FloatArray, WindForecast

PARALLEL_DOWNLOADS = 8


@dataclass(frozen=True)
class HourMessages:
    """The GRIB messages of one forecast hour of one run."""

    run_time: datetime
    valid_time: datetime
    wind_u: bytes
    wind_v: bytes
    gust: bytes | None


def fetch_wind(model: Model, run_time: datetime, hours: int, box: Box) -> WindForecast:
    """Fetch hour 0 up to the first forecast hour at or after the wanted number of hours."""
    forecast_hours = _hours_to_fetch(model, run_time, hours)
    last_time = run_time + timedelta(hours=model.forecast_hours(run_time)[-1])
    with ThreadPoolExecutor(PARALLEL_DOWNLOADS) as pool:
        messages = pool.map(lambda hour: download_hour(model, run_time, hour), forecast_hours)
        return crop_hours(model, messages, box, last_time, _folder_url(model, run_time))


def crop_hours(
    model: Model, hours: Iterator[HourMessages], box: Box, last_time: datetime, source: str
) -> WindForecast:
    """Decode the messages and keep the part in the box. The first hour counts as the run time.

    Hours are decoded one by one, because a whole grid takes far more memory than the crop.
    """
    first_hour = next(hours)
    first = decode_field(first_hour.wind_u)
    crop = crop_to_box(first.grid, *decode_coordinates(first_hour.wind_u), box)

    def read(message: bytes | None, names: frozenset[str], hour: HourMessages) -> FloatArray:
        if message is None:
            return np.full((crop.rows, crop.columns), np.nan)
        return cut(_decode_checked(message, names, hour, first), crop)

    valid_times: list[datetime] = []
    winds: list[list[FloatArray]] = []
    for hour in chain([first_hour], hours):
        valid_times.append(hour.valid_time)
        winds.append(
            [
                read(hour.wind_u, frozenset({"10u"}), hour),
                read(hour.wind_v, frozenset({"10v"}), hour),
                read(hour.gust, model.gust_names, hour),
            ]
        )
    wind_u, wind_v, gust = np.stack(winds, axis=1)
    if np.isnan(wind_u).all():
        raise ValueError(f"{model.name} has no wind in {box}.")
    return WindForecast(
        model=model.name,
        source=source,
        run_time_unix_s=int(valid_times[0].timestamp()),
        model_last_time_unix_s=int(last_time.timestamp()),
        valid_times_unix_s=[int(valid_time.timestamp()) for valid_time in valid_times],
        wind_axes=first.wind_axes,
        grid=first.grid,
        crop=crop,
        wind_u_m_per_s=wind_u,
        wind_v_m_per_s=wind_v,
        gust_m_per_s=gust,
    )


def _hours_to_fetch(model: Model, run_time: datetime, hours: int) -> tuple[int, ...]:
    available = model.forecast_hours(run_time)
    if not available:
        raise ValueError(f"{model.name} has no run at {run_time:%H:%M} UTC.")
    if not 0 <= hours <= available[-1]:
        raise ValueError(
            f"The {model.name} run from {run_time:%H:%M} UTC has hours 0 to {available[-1]}, "
            f"not {hours}."
        )
    return available[: bisect_left(available, hours) + 1]


def download_hour(model: Model, run_time: datetime, forecast_hour: int) -> HourMessages:
    index_url = f"{model.bucket_url}/{model.index_file(run_time, forecast_hour)}"
    data_url = f"{model.bucket_url}/{model.data_file(run_time, forecast_hour)}"
    ranges = model.find_wind(download.read_file(index_url).decode(), forecast_hour)
    return HourMessages(
        run_time=run_time,
        valid_time=run_time + timedelta(hours=forecast_hour),
        wind_u=download.read_range(data_url, ranges.wind_u),
        wind_v=download.read_range(data_url, ranges.wind_v),
        gust=None if ranges.gust is None else download.read_range(data_url, ranges.gust),
    )


def _decode_checked(
    message: bytes, names: frozenset[str], hour: HourMessages, first: Field
) -> FloatArray:
    """Return the values if the message is the one the index promised, on the same grid."""
    field = decode_field(message)
    if field.name not in names:
        raise ValueError(f"Expected {sorted(names)} for {hour.valid_time}, but got {field.name}.")
    if (field.run_time, field.valid_time) != (hour.run_time, hour.valid_time):
        raise ValueError(
            f"Expected {field.name} for {hour.valid_time} from the run at {hour.run_time}, "
            f"but got {field.valid_time} from the run at {field.run_time}."
        )
    if field.grid != first.grid or field.wind_axes != first.wind_axes:
        raise ValueError(
            f"{field.name} for {hour.valid_time} is on a different grid than the rest."
        )
    return field.values_m_per_s


def _folder_url(model: Model, run_time: datetime) -> str:
    folder, _, _ = model.data_file(run_time, 0).rpartition("/")
    return f"{model.bucket_url}/{folder}/"
