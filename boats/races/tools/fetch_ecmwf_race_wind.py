# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy", "omfiles", "s3fs", "weather-router-wind"]
#
# [tool.uv.sources]
# weather-router-wind = { path = "../../../weather", editable = true }
# ///
"""Fetches past ECMWF wind for the races that HRRR does not cover.

Run it with: uv run --script boats/races/tools/fetch_ecmwf_race_wind.py
The archive is the open bucket of Open-Meteo: ECMWF IFS, about 9 km, one value an hour,
licensed CC BY 4.0. It keeps whole years up to 2022 and pieces of 21 days after that.
"""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from functools import partial

import numpy as np
import s3fs
from fetch_race_wind import RACES, WEATHER, Race, races_of
from omfiles import OmFileReader
from weather_router_wind.wind_file import (
    Crop,
    FloatArray,
    LatLonGrid,
    WindForecast,
    encode_wind_file,
)

ARCHIVE = "openmeteo/data/ecmwf_ifs"
LAST_WHOLE_YEAR = 2022
HOURS_PER_PIECE = 504
PARALLEL_DOWNLOADS = 12
EPOCH = datetime(1970, 1, 1, tzinfo=UTC)

# The model grid is the reduced Gaussian grid O1280, described in docs/WIND_FILE.md.
ROWS_PER_HALF = 1280
ROW_STEP_DEG = 180 / (2 * ROWS_PER_HALF + 0.5)
# The wind file gets a regular grid that is a bit finer than the 9 km of the model.
STEP_DEG = 0.05


def main() -> None:
    files = s3fs.S3FileSystem(anon=True, config_kwargs={"user_agent": "weather-router/0.1"})
    for path in sorted(RACES.glob("*.json")):
        for race in races_of(json.loads(path.read_text())["event"], "ECMWF"):
            target = WEATHER / f"{race.name}.wind"
            if target.exists():
                print(f"{race.name}: already there")
                continue
            content = encode_wind_file(_fetch(files, race))
            target.write_bytes(content)
            print(
                f"{race.name}: from {race.first_hour:%Y-%m-%d %H} UTC, {len(content)} bytes",
                flush=True,
            )


def _fetch(files: s3fs.S3FileSystem, race: Race) -> WindForecast:
    box = race.box
    lat_deg = np.arange(box.north_deg, box.south_deg - STEP_DEG, -STEP_DEG)
    lon_deg = np.arange(box.west_deg, box.east_deg + STEP_DEG, STEP_DEG)
    hours = (race.last_hour - race.first_hour) // timedelta(hours=1) + 1
    times = [race.first_hour + timedelta(hours=hour) for hour in range(hours)]

    def read(variable: str) -> FloatArray:
        return _read(files, variable, times, lat_deg, lon_deg)

    rows, columns = len(lat_deg), len(lon_deg)
    return WindForecast(
        model="ECMWF",
        source=f"https://openmeteo.s3.amazonaws.com/{ARCHIVE.partition('/')[2]}/",
        run_time_unix_s=int(times[0].timestamp()),
        model_last_time_unix_s=int(times[-1].timestamp()),
        valid_times_unix_s=[int(time.timestamp()) for time in times],
        wind_axes="true_north",
        grid=LatLonGrid(
            float(lat_deg[0]), -STEP_DEG, float(lon_deg[0]), STEP_DEG, rows, columns, wraps=False
        ),
        crop=Crop(0, 0, rows, columns),
        wind_u_m_per_s=read("wind_u_component_10m"),
        wind_v_m_per_s=read("wind_v_component_10m"),
        gust_m_per_s=read("wind_gusts_10m"),
    )


def _read(
    files: s3fs.S3FileSystem,
    variable: str,
    times: list[datetime],
    lat_deg: FloatArray,
    lon_deg: FloatArray,
) -> FloatArray:
    """Return time, row, column, interpolated between the four model points around each point."""
    parts: dict[str, list[int]] = {}
    for time in times:
        name, hour = _file_and_hour(time)
        parts.setdefault(name, []).append(hour)
    arrays = []
    for name, file_hours in parts.items():
        reader = OmFileReader.from_fsspec(files, f"{ARCHIVE}/{variable}/{name}.om")
        window = slice(file_hours[0], file_hours[-1] + 1)
        row_position = (90 - ROW_STEP_DEG * 0.75 - lat_deg) / ROW_STEP_DEG
        upper_rows = np.floor(row_position).astype(int)
        rows = range(upper_rows.min(), upper_rows.max() + 2)
        with ThreadPoolExecutor(PARALLEL_DOWNLOADS) as pool:
            row_values = pool.map(partial(_read_row, reader, window, lon_deg), rows)
            values_of_row = dict(zip(rows, row_values, strict=True))
        share_of_lower = row_position - upper_rows
        arrays.append(
            np.stack(
                [
                    values_of_row[row] * (1 - share) + values_of_row[row + 1] * share
                    for row, share in zip(upper_rows, share_of_lower, strict=True)
                ],
                axis=1,
            )
        )
    return np.concatenate(arrays)


def _file_and_hour(time: datetime) -> tuple[str, int]:
    if time.year <= LAST_WHOLE_YEAR:
        start_of_year = datetime(time.year, 1, 1, tzinfo=UTC)
        return f"year_{time.year}", (time - start_of_year) // timedelta(hours=1)
    piece, hour = divmod((time - EPOCH) // timedelta(hours=1), HOURS_PER_PIECE)
    return f"chunk_{piece}", hour


def _read_row(reader: OmFileReader, hours: slice, lon_deg: FloatArray, row: int) -> FloatArray:
    """Return time, column for one row of the model, all in the northern half."""
    points = 20 + 4 * row
    first_of_row = 2 * row * (row + 9)
    position = (lon_deg % 360) * points / 360
    left = np.floor(position).astype(int)
    if left[-1] < left[0]:
        raise ValueError("The box crosses longitude 0, which this script cannot do.")
    first = first_of_row + int(left[0])
    values = reader[0, slice(first, first + int(left[-1] - left[0]) + 2), hours].astype(float)
    share = (position - left)[:, np.newaxis]
    left_values, right_values = values[left - left[0]], values[left - left[0] + 1]
    result: FloatArray = (left_values * (1 - share) + right_values * share).T
    return result


if __name__ == "__main__":
    main()
