# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy", "weather-router-map", "weather-router-wind"]
#
# [tool.uv.sources]
# weather-router-map = { path = "../../../map", editable = true }
# weather-router-wind = { path = "../../../weather", editable = true }
# ///
"""Corrects the archived race wind with the wind that stations measured at the time.

Run it with: uv run --script boats/races/tools/correct_race_wind.py {stations,score,write}
stations  lists the stations of each race and why others are left out, and gets their readings
score     compares numbers for the spread by leaving out one station at a time
write     writes <race>.measured.wind next to each race file that has a station

The correction is one pass. At each hour every station gives measured minus model wind, as an
east and a north difference. Their weights fall with distance, and far from any station the
model stays as it was. Race results play no part in it.

At left out stations it helps a little on the Great Lakes and off San Francisco. In the Salish
Sea it does not help.
"""

import argparse
import gzip
import itertools
import json
import struct
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import cache
from pathlib import Path
from typing import Any

import numpy as np
from fetch_race_wind import WEATHER
from ndbc_stations import (
    FloatArray,
    Station,
    find_file,
    read_stations,
    read_wind,
    reason_to_leave_out,
)
from numpy.typing import NDArray
from weather_router_wind.measured import (
    Places,
    Spread,
    cells,
    distances_nm,
    node_places,
    spread_differences,
    up_directions_deg,
)
from weather_router_wind.wind_file import FORMAT_VERSION, MAGIC, Crop, LambertGrid, LatLonGrid

Int16Array = NDArray[np.int16]
BoolArray = NDArray[np.bool_]

SUFFIX = ".measured.wind"
KN_PER_MS = 3600 / 1852

# Chosen with the score command, over all races together.
SPREAD = Spread(distance_nm=15, trust=0.4)
DISTANCES_NM = (5, 10, 15, 20, 25, 30, 40, 50, 60, 80, 120)
TRUSTS = (0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9)

# Two sensors at one place would tell each other's answer, so they are left out together.
SAME_PLACE_NM = 2.0
FIRST_LATE_YEAR = 2020
# Only keeps a calm from being divided by 0.
SMALLEST_SPEED_M_PER_S = 1e-9


@dataclass(frozen=True)
class WindFile:
    """A wind file as it is stored: the header, and variable, time, row, column in 0.01 m/s."""

    header: dict[str, Any]
    values: Int16Array
    grid: LatLonGrid | LambertGrid
    crop: Crop

    @property
    def times_unix_s(self) -> list[int]:
        times: list[int] = self.header["valid_times_unix_s"]
        return times


@dataclass(frozen=True)
class RaceStations:
    """What the stations of one race measured, and what the model has there."""

    race: str
    model: str
    times_unix_s: list[int]
    stations: list[Station]
    places: Places
    model_wind: FloatArray
    """(east, north), station, time in m/s."""
    measured_wind: FloatArray


@dataclass(frozen=True)
class Scores:
    """Station hours that were left out. All arrays have one entry for each of them."""

    event: list[str]
    year: list[int]
    station: list[str]
    measured: FloatArray
    """(east, north), station hour in m/s."""
    model: FloatArray
    corrected: FloatArray


def main() -> None:
    parser = argparse.ArgumentParser(description=(__doc__ or "").partition("\n")[0])
    parser.add_argument("command", choices=["stations", "score", "write"])
    command = parser.parse_args().command
    if command == "stations":
        _list_stations()
    elif command == "score":
        _score()
    else:
        _write()


def _list_stations() -> None:
    for path in race_files():
        file = read_wind_file(path)
        kept, left_out = _sort_stations(file)
        reasons = ", ".join(f"{name} ({reason})" for name, reason in left_out)
        used = _race_stations(path).stations
        silent = [station.name for station in kept if station not in used]
        print(
            f"{path.stem}: {len(used)} used: {' '.join(station.name for station in used)}"
            f" | no readings: {' '.join(silent)} | left out: {reasons}",
            flush=True,
        )


def _score() -> None:
    races = [race for race in map(_race_stations, race_files()) if race.stations]
    print("vector rms in kn at left out stations")
    print("distance nm " + "".join(f"  trust {trust:.1f}" for trust in TRUSTS))
    events = sorted({event_of(race.race) for race in races})
    squares: dict[Spread, dict[str, float]] = {}
    for distance_nm in DISTANCES_NM:
        line = f"{distance_nm:11d} "
        for trust in TRUSTS:
            spread = Spread(distance_nm, trust)
            scores = _leave_out_each(races, spread)
            square = ((scores.corrected - scores.measured) ** 2).sum(axis=0)
            event = np.array(scores.event)
            squares[spread] = {name: float(square[event == name].sum()) for name in events}
            line += f"{np.sqrt(square.mean()) * KN_PER_MS:11.3f}"
        print(line, flush=True)
    best = min(squares, key=lambda spread: sum(squares[spread].values()))
    print(f"best: {best}, in use: {SPREAD}")
    # The two numbers should not hang on one event.
    for name in events:
        others = min(squares, key=lambda s: sum(squares[s].values()) - squares[s][name])
        print(f"best without {name}: {others.distance_nm} nm, trust {others.trust}")

    scores = _leave_out_each(races, SPREAD)
    years = np.array(scores.year)
    groups: list[tuple[str, BoolArray]] = [
        ("all", years > 0),
        (f"before {FIRST_LATE_YEAR}", years < FIRST_LATE_YEAR),
        (f"{FIRST_LATE_YEAR} and later", years >= FIRST_LATE_YEAR),
    ]
    event = np.array(scores.event)
    groups += [(name, event == name) for name in events]
    groups += [
        (f"{name} {label}", (event == name) & chosen)
        for name in events
        for label, chosen in groups[1:3]
    ]
    groups += [
        (f"{name} {year}", (event == name) & (years == year))
        for name in events
        for year in sorted(set(years[event == name].tolist()))
    ]
    station = np.array(scores.station)
    groups += [(f"station {name}", station == name) for name in sorted(set(scores.station))]
    for label, chosen in groups:
        _print_scores(label, scores, chosen)


def _print_scores(label: str, scores: Scores, chosen: BoolArray) -> None:
    if not chosen.any():
        return
    measured = scores.measured[:, chosen]
    speed = np.hypot(*measured)
    numbers = []
    for wind in (scores.model[:, chosen], scores.corrected[:, chosen]):
        bias = (np.hypot(*wind) - speed).mean()
        rms = np.sqrt(((wind - measured) ** 2).sum(axis=0).mean())
        numbers += [bias * KN_PER_MS, rms * KN_PER_MS]
    stations = len({name for name, use in zip(scores.station, chosen, strict=True) if use})
    print(
        f"{label:42s} {stations:3d} stations {chosen.sum():5d} hours  "
        f"measured {speed.mean() * KN_PER_MS:4.1f} kn  "
        f"bias {numbers[0]:+5.2f} to {numbers[2]:+5.2f}  "
        f"rms {numbers[1]:5.2f} to {numbers[3]:5.2f}"
    )


def _write() -> None:
    for path in race_files():
        race = _race_stations(path)
        target = path.with_name(path.stem + SUFFIX)
        if not race.stations:
            print(f"{path.stem}: no station, so no file")
            continue
        file = read_wind_file(path)
        target.write_bytes(_encode(file, _correct(file, race)))
        print(f"{target.name}: {len(race.stations)} stations")


def _correct(file: WindFile, race: RaceStations) -> Int16Array:
    """Return the wind along the axes of the file, variable, time, row, column in 0.01 m/s."""
    nodes = node_places(file.grid, file.crop)
    away_nm = distances_nm(nodes, race.places)
    differences = race.measured_wind - race.model_wind
    east, north = (spread_differences(part, away_nm, SPREAD) for part in differences)
    if file.header["wind_axes"] == "grid":
        up = np.radians(up_directions_deg(file.grid, nodes.lon_deg))[:, np.newaxis]
        along_rows = east * np.cos(up) - north * np.sin(up)
        along_columns = east * np.sin(up) + north * np.cos(up)
    else:
        along_rows, along_columns = east, north
    # From node, time to time, row, column.
    added = np.stack([along_rows, along_columns]).swapaxes(1, 2)
    added = added.reshape(file.values[:2].shape) / _scale(file)
    wind = file.values[:2]
    # Whole numbers, so a node that no station reaches keeps exactly the wind it had.
    corrected: Int16Array = (wind + np.rint(added)).astype(np.int16)
    return corrected


def _encode(file: WindFile, wind: Int16Array) -> bytes:
    """Return the same file with other wind. Gusts are left out, as nothing corrected them."""
    model = f"{file.header['model']} with buoys"
    variables = file.header["variables"][:2]
    header = json.dumps({**file.header, "model": model, "variables": variables}).encode()
    content = struct.pack("<I", len(header)) + header + wind.astype("<i2").tobytes()
    return MAGIC + bytes([FORMAT_VERSION]) + gzip.compress(content, mtime=0)


def _leave_out_each(races: list[RaceStations], spread: Spread) -> Scores:
    """Predict each station from the others. Files of one event can share a station hour."""
    seen: set[tuple[str, str, int]] = set()
    event, year, name = [], [], []
    measured, model, corrected = [], [], []
    for race in races:
        away_nm = distances_nm(race.places, race.places)
        others_nm = np.where(away_nm <= SAME_PLACE_NM, np.inf, away_nm)
        differences = race.measured_wind - race.model_wind
        correction = np.stack([spread_differences(part, others_nm, spread) for part in differences])
        for row, column in zip(*np.nonzero(~np.isnan(differences[0])), strict=True):
            time_s = race.times_unix_s[column]
            key = (race.model, race.stations[row].name, time_s)
            if key in seen:
                continue
            seen.add(key)
            event.append(event_of(race.race))
            year.append(datetime.fromtimestamp(time_s, UTC).year)
            name.append(race.stations[row].name)
            measured.append(race.measured_wind[:, row, column])
            model.append(race.model_wind[:, row, column])
            corrected.append(race.model_wind[:, row, column] + correction[:, row, column])
    winds = (np.array(wind).T for wind in (measured, model, corrected))
    return Scores(event, year, name, *winds)


@cache
def _race_stations(path: Path) -> RaceStations:
    file = read_wind_file(path)
    kept, _ = _sort_stations(file)
    winds = [(station, read_wind(station, file.times_unix_s)) for station in kept]
    with_wind = [(station, wind) for station, wind in winds if not np.isnan(wind).all()]
    stations = [station for station, _ in with_wind]
    places = _places(stations)
    measured = (
        np.stack([wind for _, wind in with_wind], axis=1) if with_wind else np.zeros((2, 0, 0))
    )
    return RaceStations(
        path.stem,
        file.header["model"],
        file.times_unix_s,
        stations,
        places,
        model_wind_at(file, places),
        measured,
    )


def _sort_stations(file: WindFile) -> tuple[list[Station], list[tuple[str, str]]]:
    """Return the stations on the grid that can be used, and the others with the reason."""
    kept, left_out = [], []
    moments = [datetime.fromtimestamp(time_s, UTC) for time_s in file.times_unix_s]
    for station in stations_on_grid(file):
        if not any(find_file(station, moment) for moment in (moments[0], moments[-1])):
            continue
        reason = _reason_to_leave_out(station)
        if reason:
            left_out.append((station.name, reason))
        else:
            kept.append(station)
    return kept, left_out


@cache
def _reason_to_leave_out(station: Station) -> str | None:
    return reason_to_leave_out(station)


def stations_on_grid(file: WindFile) -> Iterator[Station]:
    """The grid already reaches about 40 miles past the course. Beyond it there is no model."""
    stations = read_stations()
    rows, columns = cells(file.grid, file.crop, _places(stations))
    for station, row, column in zip(stations, rows, columns, strict=True):
        if 0 <= row <= file.crop.rows - 1 and 0 <= column <= file.crop.columns - 1:
            yield station


def _places(stations: list[Station]) -> Places:
    return Places(
        np.array([station.lat_deg for station in stations], dtype=float),
        np.array([station.lon_deg for station in stations], dtype=float),
    )


def model_wind_at(file: WindFile, places: Places) -> FloatArray:
    """Return (east, north), place, time in m/s, read between the four nodes around a place."""
    rows, columns = cells(file.grid, file.crop, places)
    row = np.clip(np.floor(rows).astype(int), 0, file.crop.rows - 2)
    column = np.clip(np.floor(columns).astype(int), 0, file.crop.columns - 2)
    nodes = node_places(file.grid, file.crop)
    up = np.zeros((file.crop.rows, file.crop.columns))
    if file.header["wind_axes"] == "grid":
        up = np.radians(up_directions_deg(file.grid, nodes.lon_deg)).reshape(up.shape)
    wind = np.zeros((2, len(row), len(file.times_unix_s)))
    speed = np.zeros(wind.shape[1:])
    for down, right in itertools.product((0, 1), (0, 1)):
        at = (row + down, column + right)
        share = np.abs(1 - down - (rows - row)) * np.abs(1 - right - (columns - column))
        u, v = file.values[(slice(0, 2), slice(None), *at)] * _scale(file)
        east = u * np.cos(up[at]) + v * np.sin(up[at])
        north = v * np.cos(up[at]) - u * np.sin(up[at])
        wind += (np.stack([east, north]) * share).swapaxes(1, 2)
        speed += (np.hypot(east, north) * share).T
    # The router adds up speed as speed, so that wind from two sides does not cancel out.
    wind *= speed / np.maximum(np.hypot(*wind), SMALLEST_SPEED_M_PER_S)
    return wind


def _scale(file: WindFile) -> float:
    return float(file.header["variables"][0]["scale"])


def read_wind_file(path: Path) -> WindFile:
    content = gzip.decompress(path.read_bytes()[len(MAGIC) + 1 :])
    (length,) = struct.unpack("<I", content[:4])
    header = json.loads(content[4 : 4 + length])
    fields = {name: value for name, value in header["grid"].items() if name not in ("kind", "crop")}
    kinds = {"lat_lon": LatLonGrid, "lambert": LambertGrid}
    crop = Crop(**header["grid"]["crop"])
    shape = (len(header["variables"]), len(header["valid_times_unix_s"]), crop.rows, crop.columns)
    values = np.frombuffer(content[4 + length :], dtype="<i2").reshape(shape)
    return WindFile(header, values, kinds[header["grid"]["kind"]](**fields), crop)


def race_files() -> list[Path]:
    """The archived wind only. Corrected files have one more part in their names."""
    return [path for path in sorted(WEATHER.glob("*.wind")) if path.name.count(".") == 1]


def event_of(race: str) -> str:
    """Race files are named event, year, course."""
    parts = race.split("-")
    year = next(index for index, part in enumerate(parts) if part.isdigit() and len(part) == 4)
    return "-".join(parts[:year])


if __name__ == "__main__":
    main()
