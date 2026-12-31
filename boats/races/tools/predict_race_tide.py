# /// script
# requires-python = ">=3.12"
# dependencies = ["h5py", "numpy", "requests", "s3fs", "scipy", "utide", "weather-router-wind"]
#
# [tool.uv.sources]
# weather-router-wind = { path = "../../../weather", editable = true }
# ///
"""Predicts the tidal current for the Salish Sea races before the SSCOFS archive starts.

Run it with:
uv run --script boats/races/tools/predict_race_tide.py fit SAMPLES_FOLDER
uv run --script boats/races/tools/predict_race_tide.py predict [EVENT ...]

Tides repeat, so the tide of any year follows from the tide of a few years. "fit" reads the
surface current of about 2100 hours spread over two years (7 GB) and fits the tide at each
triangle of the model. "predict" adds up the tide for the hours of each race. What wind, rivers
and weather do to the current on a given day is not in it, only their average over the year.
"""

import argparse
import threading
from collections.abc import Iterable, Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
import requests
from fetch_race_current import (
    EVENTS,
    FIRST_YEAR,
    FloatArray,
    IntArray,
    Target,
    all_races,
    file_name,
    forecast,
    target_grid,
)
from fetch_race_wind import RACES, WEATHER, Race
from numpy.typing import NDArray
from utide._ut_constants import ut_constants
from utide.harmonics import FUV
from weather_router_wind.wind_file import encode_current_file

TIDE_FILE = WEATHER / "salish-sea-tide.npz"
MODEL = "SSCOFS tide"

FIRST_SAMPLE = datetime(2025, 1, 1, tzinfo=UTC)
LAST_SAMPLE = datetime(2026, 12, 29, tzinfo=UTC)
# One hour is taken at random from every block, so all parts of the tide and the year count.
HOURS_PER_BLOCK = 8
# Races with a real SSCOFS current are left out, so that they can test the fit.
GAP_ROUND_RACES = timedelta(hours=12)

PARALLEL_DOWNLOADS = 14
FILE_BYTES = 210_525_170
TRIANGLES_PER_CHUNK = 144_470
# Where the surface layer of each chunk starts. It is the same in every file, and the model
# writes it uncompressed, so 3.5 MB of the 210 MB are enough.
EAST_OFFSETS = (97_566_290, 99_877_810, 102_189_330)
NORTH_OFFSETS = (118_373_106, 120_684_626, 122_996_146)
STORED_M_PER_S = 0.001

# The largest tides, the slow ones, and those that shallow water makes out of the large ones.
CONSTITUENTS = [
    "SA",
    "SSA",
    "MM",
    "MSF",
    "MF",
    "2Q1",
    "Q1",
    "RHO1",
    "O1",
    "NO1",
    "P1",
    "S1",
    "K1",
    "J1",
    "OO1",
    "2N2",
    "MU2",
    "N2",
    "NU2",
    "M2",
    "LDA2",
    "L2",
    "T2",
    "S2",
    "K2",
    "2SM2",
    "MO3",
    "M3",
    "SO3",
    "MK3",
    "SK3",
    "MN4",
    "M4",
    "SN4",
    "MS4",
    "MK4",
    "S4",
    "2MK5",
    "2SK5",
    "2MN6",
    "M6",
    "2MS6",
    "2SM6",
    "3MK7",
    "M8",
]
MIDDLE_LAT_DEG = 48.8
TRIANGLES_AT_ONCE = 10_000

session = threading.local()


def main() -> None:
    parser = argparse.ArgumentParser(description="predict the tidal current for old races")
    commands = parser.add_subparsers(required=True, dest="command")
    commands.add_parser("fit").add_argument("samples", type=Path, metavar="SAMPLES_FOLDER")
    commands.add_parser("predict").add_argument("events", nargs="*", metavar="EVENT")
    arguments = parser.parse_args()
    if arguments.command == "fit":
        fit(arguments.samples)
    else:
        predict(arguments.events or list(EVENTS))


def fit(folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    races = [race for event in EVENTS for race in all_races(event)]
    triangles = _triangles_of(races)
    times = sample_times([race for race in races if race.first_hour.year >= FIRST_YEAR])
    print(f"{len(triangles)} triangles, {len(times)} hours", flush=True)
    with ThreadPoolExecutor(PARALLEL_DOWNLOADS) as pool:
        got = list(pool.map(lambda time: _download(folder, triangles, time), times))
    times = [time for time, there in zip(times, got, strict=True) if there]
    print(f"{len(times)} hours are there", flush=True)
    np.savez(TIDE_FILE, triangles=triangles, parts=_fit(folder, triangles, times))
    print(f"Wrote {TIDE_FILE}")


def _triangles_of(races: Iterable[Race]) -> IntArray:
    """Return the triangles that hold a grid point of any race."""
    boxes = {race.box: race for race in races}
    used = [np.unique(target_grid(race).triangle) for race in boxes.values()]
    triangles: IntArray = np.unique(np.concatenate(used))
    return triangles[triangles >= 0]


def sample_times(left_out: list[Race]) -> list[datetime]:
    # A fixed seed gives the same hours in every run.
    random = np.random.default_rng(1)
    blocks = (LAST_SAMPLE - FIRST_SAMPLE) // timedelta(hours=HOURS_PER_BLOCK)
    hours = np.arange(blocks) * HOURS_PER_BLOCK + random.integers(HOURS_PER_BLOCK, size=blocks)
    times = [FIRST_SAMPLE + timedelta(hours=int(hour)) for hour in hours]
    return [
        time
        for time in times
        if not any(
            race.first_hour - GAP_ROUND_RACES <= time <= race.last_hour + GAP_ROUND_RACES
            for race in left_out
        )
    ]


def _download(folder: Path, triangles: IntArray, time: datetime) -> bool:
    """Keep the current of one hour in a file. Returns false if the archive lacks the hour."""
    path = _sample_path(folder, time)
    if path.exists():
        return True
    axes = []
    for offsets in (EAST_OFFSETS, NORTH_OFFSETS):
        layer = [_read_floats(file_name(time), offset) for offset in offsets]
        if any(part is None for part in layer):
            return False
        axes.append(np.concatenate([part for part in layer if part is not None])[triangles])
    current = np.stack(axes)
    if not (np.abs(current) < 10).all():
        raise ValueError(f"The values at {time} are not a current.")
    unfinished = path.with_suffix(".part")
    unfinished.write_bytes(np.rint(current / STORED_M_PER_S).astype("<i2").tobytes())
    unfinished.rename(path)
    return True


def _sample_path(folder: Path, time: datetime) -> Path:
    return folder / f"{time:%Y%m%d%H}.i2"


def _read_floats(file_name: str, offset: int) -> FloatArray | None:
    if not hasattr(session, "web"):
        session.web = requests.Session()
        session.web.headers["User-Agent"] = "weather-router/0.1"
        session.web.mount("https://", requests.adapters.HTTPAdapter(max_retries=3))
    bucket, _, key = file_name.partition("/")
    last = offset + 4 * TRIANGLES_PER_CHUNK - 1
    answer = session.web.get(
        f"https://{bucket}.s3.amazonaws.com/{key}",
        headers={"Range": f"bytes={offset}-{last}"},
        timeout=60,
    )
    if answer.status_code == 404:
        return None
    answer.raise_for_status()
    if answer.headers["Content-Range"] != f"bytes {offset}-{last}/{FILE_BYTES}":
        raise ValueError(f"{file_name} has another size, so the offsets do not fit.")
    return np.frombuffer(answer.content, "<f4").astype(float)


def _fit(folder: Path, triangles: IntArray, times: list[datetime]) -> NDArray[np.float32]:
    """Return axis, part of the tide, triangle, by least squares."""
    samples = np.stack(
        [np.fromfile(_sample_path(folder, time), "<i2").reshape(2, -1) for time in times]
    )
    solve = np.linalg.pinv(tide_terms(times))
    parts = np.empty((2, len(solve), len(triangles)), dtype=np.float32)
    for first in range(0, len(triangles), TRIANGLES_AT_ONCE):
        piece = slice(first, first + TRIANGLES_AT_ONCE)
        for axis in range(2):
            parts[axis, :, piece] = solve @ (samples[:, axis, piece] * STORED_M_PER_S)
    return parts


def tide_terms(times: list[datetime]) -> FloatArray:
    """Return time, part: the average, and a cosine and a sine for every constituent.

    Their size and timing change over 18.6 years with the path of the moon. The terms contain
    that change, so a fit to 2025 also holds for 2014.
    """
    names = [str(name) for name in ut_constants.const.name]
    # utide counts days from the year 1.
    days = np.array([time.toordinal() + time.hour / 24 for time in times])
    size, shift, angle = FUV(
        days, days.mean(), [names.index(name) for name in CONSTITUENTS], MIDDLE_LAT_DEG, [0] * 4
    )
    turn = 2 * np.pi * (angle + shift)
    terms: FloatArray = np.hstack(
        [np.ones((len(times), 1)), size * np.cos(turn), size * np.sin(turn)]
    )
    return terms


def predict(events: list[str]) -> None:
    content = np.load(TIDE_FILE)
    triangles, parts = content["triangles"], content["parts"]
    for race in _old_races(events):
        path = WEATHER / f"{race.name}.current"
        if path.exists():
            print(f"{race.name}: already there", flush=True)
            continue
        times = hours_of(race)
        target = target_grid(race)
        grid = tide_on_grid(triangles, parts, target, times)
        path.write_bytes(encode_current_file(forecast(times, target, grid, MODEL)))
        print(f"{race.name}: {len(times)} hours, {path.stat().st_size / 1e6:.1f} MB", flush=True)


def _old_races(events: list[str]) -> Iterator[Race]:
    for event in events:
        if not (RACES / f"{event}.json").exists():
            raise ValueError(f"There is no event {event}.")
        yield from (race for race in all_races(event) if race.first_hour.year < FIRST_YEAR)


def hours_of(race: Race) -> list[datetime]:
    hours = (race.last_hour - race.first_hour) // timedelta(hours=1) + 1
    return [race.first_hour + timedelta(hours=hour) for hour in range(hours)]


def tide_on_grid(
    triangles: IntArray, parts: NDArray[np.float32], target: Target, times: list[datetime]
) -> FloatArray:
    """Return (east, north), time, row, column in m/s, with NaN on land."""
    water = target.triangle >= 0
    place = np.searchsorted(triangles, target.triangle[water])
    grid = np.full((2, len(times), *water.shape), np.nan)
    grid[:, :, water] = tide_terms(times) @ parts[:, :, place]
    return grid


if __name__ == "__main__":
    main()
