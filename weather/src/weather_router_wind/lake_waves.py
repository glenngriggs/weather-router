"""Waves on the Great Lakes from NOAA's lake wave model (GLWU).

The files are only on NOMADS, which does not let web pages read them.
"""

import urllib.parse
from dataclasses import dataclass
from datetime import datetime, timedelta

import numpy as np

from weather_router_wind import download
from weather_router_wind.box import Box, crop_to_box, cut
from weather_router_wind.download import MissingFileError
from weather_router_wind.grib import (
    Field,
    decode_coordinates,
    decode_field,
    split_messages,
)
from weather_router_wind.wind_file import FloatArray, WaveForecast

MODEL_NAME = "NOAA Great Lakes waves"
NOMADS_URL = "https://nomads.ncep.noaa.gov"
RUN_FOLDER = "glwu.{run:%Y%m%d}"
RUN_FILE = "glwu.grlc_2p5km.t{run:%H}z.grib2"

# The runs at 01, 07, 13 and 19 UTC go on for 149 hours. The other hours have only short runs.
HOURS_BETWEEN_RUNS = 6
FIRST_RUN_HOUR = 1
LAST_HOUR = 149
# NOMADS keeps two days. A run older than one day has missed four newer ones.
SEARCH_BACK_HOURS = 24
# After two days a forecast does not change much from one hour to the next.
KEPT_HOURS = (*range(48 + 1), *range(51, 120 + 1, 3))

HEIGHT, PERIOD, FROM_DEG = "swh", "perpw", "dirpw"

# Together they hold every point of the model that has water. Lake St. Clair is with Lake Erie.
LAKES = {
    "superior": Box(46.3, -92.3, 49.1, -84.3),
    "michigan": Box(41.5, -88.2, 46.2, -84.6),
    "huron": Box(42.9, -84.9, 46.5, -79.5),
    "erie": Box(41.2, -83.6, 43.0, -78.8),
    "ontario": Box(43.1, -80.0, 44.4, -75.9),
}


@dataclass(frozen=True)
class LakeRun:
    """All fields of one run on the whole grid, by their name and time."""

    run_time: datetime
    source: str
    fields: dict[tuple[str, datetime], Field]
    lat_deg: FloatArray
    lon_deg: FloatArray


def fetch_lake_waves(run_time: datetime) -> dict[str, WaveForecast]:
    """Return the forecast of this run for each lake that has waves in every hour.

    A lake can have none when it is covered with ice, and the engine refuses such a file.
    """
    run = decode_run(run_time, _file_url(run_time), download.read_file(_waves_url(run_time)))
    lakes = {lake: cut_to_lake(run, box) for lake, box in LAKES.items()}
    with_waves = {
        lake: waves
        for lake, waves in lakes.items()
        if np.isfinite(waves.height_m).any(axis=(1, 2)).all()
    }
    if not with_waves:
        raise ValueError(f"The lake waves from {run_time} have no values.")
    return with_waves


def decode_run(run_time: datetime, source: str, content: bytes) -> LakeRun:
    messages = list(split_messages(content))
    decoded = [decode_field(message) for message in messages]
    fields = {(field.name, field.valid_time): field for field in decoded}
    wanted = {(name, time) for name in (HEIGHT, PERIOD, FROM_DEG) for time in kept_times(run_time)}
    if missing := wanted - fields.keys():
        raise ValueError(f"The lake waves from {run_time} lack {len(missing)} fields.")
    grid = decoded[0].grid
    if any(field.run_time != run_time or field.grid != grid for field in decoded):
        raise ValueError(f"The lake waves are not all from the run at {run_time} on one grid.")
    return LakeRun(run_time, source, fields, *decode_coordinates(messages[0]))


def kept_times(run_time: datetime) -> list[datetime]:
    return [run_time + timedelta(hours=hour) for hour in KEPT_HOURS]


def cut_to_lake(run: LakeRun, box: Box) -> WaveForecast:
    times = kept_times(run.run_time)
    grid = run.fields[HEIGHT, times[0]].grid
    crop = crop_to_box(grid, run.lat_deg, run.lon_deg, box)

    def series(name: str) -> FloatArray:
        return np.stack([cut(run.fields[name, time].values, crop) for time in times])

    height_m, period_s, east_m, north_m = wave_variables(
        series(HEIGHT), series(PERIOD), series(FROM_DEG)
    )
    return WaveForecast(
        model=MODEL_NAME,
        source=run.source,
        run_time_unix_s=int(run.run_time.timestamp()),
        model_last_time_unix_s=int((run.run_time + timedelta(hours=LAST_HOUR)).timestamp()),
        valid_times_unix_s=[int(time.timestamp()) for time in times],
        grid=grid,
        crop=crop,
        height_m=height_m,
        period_s=period_s,
        east_m=east_m,
        north_m=north_m,
    )


def wave_variables(
    height_m: FloatArray, period_s: FloatArray, from_deg: FloatArray
) -> tuple[FloatArray, FloatArray, FloatArray, FloatArray]:
    """Return height, period and the arrow of the wave file. GLWU says where waves come from."""
    # On flat water GLWU gives no direction, and an arrow of length 0 needs none.
    from_rad = np.radians(np.where(height_m == 0, 0, from_deg))
    values = np.stack(
        [height_m, period_s, -height_m * np.sin(from_rad), -height_m * np.cos(from_rad)]
    )
    values[:, np.isnan(values).any(axis=0)] = np.nan
    height, period, east, north = values
    return height, period, east, north


def newest_run(now: datetime) -> datetime:
    """Return the newest long run whose index lists the last hour, because then it is complete."""
    this_hour = now.replace(minute=0, second=0, microsecond=0)
    hours_since_run = (this_hour.hour - FIRST_RUN_HOUR) % HOURS_BETWEEN_RUNS
    for hours_back in range(hours_since_run, SEARCH_BACK_HOURS + 1, HOURS_BETWEEN_RUNS):
        run_time = this_hour - timedelta(hours=hours_back)
        try:
            index = download.read_file(f"{_file_url(run_time)}.idx").decode()
        except MissingFileError:
            continue
        if f":{LAST_HOUR} hour fcst:" in index:
            return run_time
    raise ValueError(f"NOAA has no complete lake wave run from the last {SEARCH_BACK_HOURS} hours.")


def _file_url(run_time: datetime) -> str:
    folder = RUN_FOLDER.format(run=run_time)
    return f"{NOMADS_URL}/pub/data/nccf/com/glwu/prod/{folder}/{RUN_FILE.format(run=run_time)}"


def _waves_url(run_time: datetime) -> str:
    """NOMADS can leave out the other 16 variables, which saves three quarters of the download."""
    query = {
        "dir": f"/{RUN_FOLDER.format(run=run_time)}",
        "file": RUN_FILE.format(run=run_time),
        "var_HTSGW": "on",
        "var_PERPW": "on",
        "var_DIRPW": "on",
        "lev_surface": "on",
    }
    return f"{NOMADS_URL}/cgi-bin/filter_glwu.pl?{urllib.parse.urlencode(query)}"
