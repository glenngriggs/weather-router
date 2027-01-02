# /// script
# requires-python = ">=3.12"
# dependencies = [
#     "numpy",
#     "weather-router-backtest",
#     "weather-router-map",
#     "weather-router-wind",
# ]
#
# [tool.uv.sources]
# weather-router-backtest = { path = ".", editable = true }
# weather-router-map = { path = "../map", editable = true }
# weather-router-wind = { path = "../weather", editable = true }
# ///
"""Compares model wind with buoys and shore stations.

Run it in backtest/ with: uv run --script check_wind.py {came,forecasts,correction,answer}
[--region REGION] [--program PATH]. The region is Lake Michigan if there is no other.
came        both versions of the wind that came
forecasts   what HRRR, RRFS, ECMWF and Best had said 6 to 48 hours before, next to what came
correction  what the steady corrections of HRRR change on the lake and off California; its rule
            is in docs/BACKTEST.md
answer      whether ECMWF alone takes the place of Best, by the rule in "The question for the held
            back weeks" in docs/BACKTEST.md. It needs the results of
            weather-router-backtest run --corrected, and with --held-back those of the held back
            weeks. Only this command ever reads an hour of a held back week, and only with the flag

It takes the recent weeks that are not held back and have their files, each from its first departure
until the next Monday. These rules were fixed before the
first comparison:
- The stations have to pass the rules in boats/races/tools/ndbc_stations.py.
- Buoys and the Harrison-Dever Crib count in all hours. A shore station only counts when the wind it
  measures comes over 10 miles of open water, because land slows the wind.
- All sources are compared in the same hours. If one of them has no wind, the hour is left out.
- The wind speed that sorts an hour into a class is the mean of the measurement and the models. With
  the measured speed alone, every model would look too weak in strong wind.
- The hours ahead are counted from the HRRR run of 18 UTC. The sailor sees that run together with
  the RRFS and ECMWF runs of 12 UTC, which are 6 hours older.
"""

import argparse
import math
import subprocess
import sys
import tempfile
from collections.abc import Callable, Iterator
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime
from itertools import pairwise
from pathlib import Path

import numpy as np
from numpy.typing import NDArray
from weather_router_wind.correction import (
    CORRECTIONS,
    Corrections,
    correct_wind_file,
    read_corrections,
)
from weather_router_wind.observations import factor_to_10_m

from weather_router_backtest.forecast_jobs import forecast_path
from weather_router_backtest.past_weather import came_models, came_path
from weather_router_backtest.plan import WEATHER, Group, Region, departure, read_plan
from weather_router_backtest.report import compare_with_best
from weather_router_backtest.run import BEST, PROGRAM, REPO, corrected_path

sys.path.insert(0, str(REPO / "boats/races/tools"))
import ndbc_stations
from ndbc_stations import DIRECTIONS, SHORE_NM, Station

FloatArray = NDArray[np.float64]
BoolArray = NDArray[np.bool_]
FilesOf = Callable[[Group, date], dict[str, list[Path]]]
"""The files of each source for a day, or nothing if the day is left out."""

# Best and the wind that came are looked at too, but do not sort an hour into a class. Best is made
# of the forecasts, and the wind that came would count its model twice.
CAME_ENDING = " came"
OTHER = "ECMWF"
"""The source that could take the place of Best."""
HOURS_AHEAD = (6, 12, 24, 36, 48)
HOURS_AHEAD_AT_DEPARTURE = 6
CORRECTED = "HRRR corrected"
SAILED_WEEKS = ("2026-09-28", "2026-10-05", "2026-10-19", "2026-10-26", "2026-11-09")
"""The weeks of the first results. Weeks that are downloaded later do not change the answers."""
WEST_COAST = "california"
FEWEST_STATIONS = 5
FEWEST_BETTER_WEEKS = 4
ROUNDING_KN = 0.01
"""Wind files keep the wind in whole steps, so a turn changes the speed by a hair."""
ASKED_REGIONS = ("new-england", "newport-bermuda", "california")
"""The regions of the question for the held back weeks."""
LISTED_MONTHS = tuple(datetime(2026, month, 1, tzinfo=UTC) for month in (9, 10, 11))
"""A buoy counts if NDBC has a file of it for one of these. That was fixed for the open weeks."""
MIDDLE_BUOY = "45002"
CRIB = "chii2"
AROUND_HAWAII = ("51000", "51002", "51003", "51004")
"""The other buoys in the box of the ocean are off California."""
# In the box of the lake, but on Green Bay, Lake Huron and the St. Marys River.
NOT_ON_THE_LAKE = (
    *("45014", "45184", "45185", "cbrw3", "gblw3", "gbww3", "mnmm4"),
    *("cygm4", "wnem4"),
)
OPEN_WATER_NM = 10.0
MODEL_HEIGHT_M = 10.0
KN_PER_M_PER_S = 3600 / 1852
HOUR_S = 3600
DAY_S = 24 * HOUR_S
SPEED_CLASSES_KN = (0, 7, 14, 21, math.inf)
FEWEST_HOURS = 24
"""A line with less than a day of readings says nothing."""
FEWEST_BLOCKS = 3
"""With fewer days or weeks to draw from, a range would look far too narrow."""
DRAWS = 2000
RANGE_PERCENT = (5, 95)


@dataclass(frozen=True)
class Hours:
    """Station hours. The winds are (east, north), hour in knots."""

    station: NDArray[np.str_]
    block: NDArray[np.int64]
    """Hours with the same number have much the same weather."""
    hours_ahead: NDArray[np.int64]
    measured: FloatArray
    models: dict[str, FloatArray]

    def only(self, wanted: BoolArray) -> "Hours":
        return Hours(
            self.station[wanted],
            self.block[wanted],
            self.hours_ahead[wanted],
            self.measured[:, wanted],
            {model: wind[:, wanted] for model, wind in self.models.items()},
        )

    def on_the_water(self) -> BoolArray:
        return self.is_buoy() | (self.station == CRIB)

    def is_buoy(self) -> BoolArray:
        # The names of shore stations begin with letters.
        return np.char.isdigit(self.station)


def main() -> None:
    parser = argparse.ArgumentParser(description=(__doc__ or "").partition("\n")[0])
    parser.add_argument("command", choices=["came", "forecasts", "correction", "answer"])
    parser.add_argument("--held-back", action="store_true", help="only for answer")
    parser.add_argument("--program", type=Path, default=PROGRAM)
    plan = read_plan()
    lake = plan.regions[0]
    regions = {region.name: region for region in plan.regions}
    parser.add_argument("--region", choices=regions, default=lake.name, help="not for correction")
    arguments = parser.parse_args()
    ndbc_stations.DOWNLOADS = WEATHER / "ndbc"
    # NDBC does not have to know the name of this project.
    ndbc_stations.USER_AGENT = "Python-urllib/3"
    weeks = [
        group
        for group in plan.groups
        if group.is_recent and not group.is_held_back and group.name in SAILED_WEEKS
    ]
    if arguments.command == "correction":
        corrections = read_corrections(CORRECTIONS / "hrrr.json")
        speed_only = [replace(entry, turn_deg=0.0) for entry in corrections.corrections]
        for region, tested in (
            (lake, corrections),
            (regions[WEST_COAST], replace(corrections, corrections=speed_only)),
        ):
            stations = list(_stations(region))
            _check_correction(arguments.program, region, weeks, stations, tested)
        return
    if arguments.command == "answer":
        if arguments.held_back:
            weeks = [group for group in plan.groups if group.is_recent and group.is_held_back]
        for name in ASKED_REGIONS:
            _answer(arguments.program, regions[name], weeks)
        return
    region = regions[arguments.region]
    check = _check_came if arguments.command == "came" else _check_forecasts
    check(arguments.program, region, weeks, list(_stations(region)))


def _check_came(program: Path, region: Region, weeks: list[Group], stations: list[Station]) -> None:
    parts = []
    came = came_models(region)
    for week in weeks:
        # Where HRRR ends, ECMWF takes over, as in the wind that the boat sails in.
        files = {
            model: [came_path(region, week, other) for other in came[index:]]
            for index, model in enumerate(came)
        }
        if not _all_exist(files):
            continue
        print(f"Week of {week.name}")
        first_departure = int(departure(week.days[0], 0).timestamp())
        times = range(first_departure, first_departure + 6 * DAY_S, HOUR_S)
        for station in stations:
            hours = _read_hours(program, files, station, times)
            # Whole days are drawn for the range.
            parts.append(replace(hours, block=np.array(times) // DAY_S))
    hours = _same_hours(_join(parts))
    is_buoy = hours.is_buoy()
    _report("Buoy 45002, middle of the lake", hours.only(hours.station == MIDDLE_BUOY))
    _report("Harrison-Dever Crib, off Chicago", hours.only(hours.station == CRIB))
    _report("Other buoys", hours.only(is_buoy & (hours.station != MIDDLE_BUOY)))
    _report("Buoys around Hawaii", hours.only(np.isin(hours.station, AROUND_HAWAII)))
    _report("All on the water", hours.only(hours.on_the_water()))
    _report("On the shore, wind from the water", hours.only(~hours.on_the_water()))
    _report_each_station(hours)


def _check_forecasts(
    program: Path, region: Region, weeks: list[Group], stations: list[Station]
) -> None:
    hours = _read_forecasts(program, weeks, stations, _forecast_files(region))
    is_on_water = hours.on_the_water()
    _report("Buoy 45002, middle of the lake", hours.only(hours.station == MIDDLE_BUOY))
    _report("Harrison-Dever Crib, off Chicago", hours.only(hours.station == CRIB))
    for title, wanted in (
        ("All on the water", is_on_water),
        ("Buoys around Hawaii", np.isin(hours.station, AROUND_HAWAII)),
        ("On the shore, wind from the water", ~is_on_water),
    ):
        group = hours.only(wanted)
        if not len(group.station):
            continue
        _report(title, group)
        for ahead_h in HOURS_AHEAD:
            _report_line(f"{ahead_h} h ahead", group.only(group.hours_ahead == ahead_h))
        for number, week in enumerate(weeks):
            in_week = group.only(group.block == number)
            if len(in_week.station):
                _report_line(week.name, in_week)
    _report_each_station(hours)


def _forecast_files(region: Region, is_corrected: bool = False) -> FilesOf:
    """The forecasts of a day, Best and the wind that came, to compare them in the same hours."""

    def files_of(week: Group, day: date) -> dict[str, list[Path]]:
        files = {model: [forecast_path(region, day, model)] for model in region.models}
        if is_corrected:
            files["HRRR"] = [corrected_path(region, day)]
        missing = [model for model, [file] in files.items() if not file.exists()]
        if missing:
            print(f"{day} has no {', '.join(missing)}")
        if len(missing) == len(files):
            return {}
        files[BEST] = [file for [file] in files.values() if file.exists()]
        for model in came_models(region):
            files[model + CAME_ENDING] = [came_path(region, week, model)]
        return files

    return files_of


def _answer(program: Path, region: Region, weeks: list[Group]) -> None:
    """Print yes if ECMWF alone was closer than Best in every part of the rule."""
    print(f"\n{region.title}")
    arrival = compare_with_best(region, OTHER, is_held_back=weeks[0].is_held_back)
    planned_days = {f"{day}" for week in weeks for day in week.days}
    if missing_days := planned_days - arrival.days:
        print(f"No answer yet: {len(missing_days)} of {len(planned_days)} days are not sailed.")
        return
    buoys = [
        station
        for station in _stations(region)
        if station.name.isdigit()
        and any(ndbc_stations.find_file(station, month) for month in LISTED_MONTHS)
    ]
    print(f"Buoys: {', '.join(buoy.name for buoy in buoys)}")
    if without_file := _buoys_without_december(buoys, weeks):
        print(f"No answer yet: NDBC has no file for December of {', '.join(without_file)}.")
        return
    hours = _read_forecasts(program, weeks, buoys, _forecast_files(region, is_corrected=True))
    in_weeks = [hours.only(hours.block == number) for number in range(len(weeks))]
    if empty := [
        week.name for week, in_week in zip(weeks, in_weeks, strict=True) if not len(in_week.station)
    ]:
        print(f"No answer yet: the buoys have no wind in the week of {', '.join(empty)}.")
        return
    print(f"Best minus {OTHER}, average size of the error in {arrival.passages} passages:")
    for case, points in arrival.points.items():
        print(f"  {case}: {points:+.2f} points")
    for title, part in (
        ("all buoys", hours),
        *((week.name, in_week) for week, in_week in zip(weeks, in_weeks, strict=True)),
    ):
        print(
            f"  {title}, {len(part.station)} hours: vector error {OTHER} "
            f"{_vector_error_kn(part, OTHER):.2f} kn, Best {_vector_error_kn(part, BEST):.2f} kn; "
            f"speed error {OTHER} {_mean_speed_error_kn(part, OTHER):+.2f} kn, "
            f"Best {_mean_speed_error_kn(part, BEST):+.2f} kn"
        )
    lower_weeks = sum(_has_lower_vector_error(in_week) for in_week in in_weeks)
    parts = {
        "closer arrival in all four cases": all(points > 0 for points in arrival.points.values()),
        "lower vector error": _has_lower_vector_error(hours),
        "smaller mean speed error": abs(_mean_speed_error_kn(hours, OTHER))
        < abs(_mean_speed_error_kn(hours, BEST)),
        f"lower vector error in all weeks but one, here {lower_weeks} of {len(weeks)}": lower_weeks
        >= len(weeks) - 1,
    }
    for name, is_met in parts.items():
        print(f"  {name}: {'yes' if is_met else 'no'}")
    print(f"Answer: {'yes' if all(parts.values()) else 'no'}")


def _buoys_without_december(buoys: list[Station], weeks: list[Group]) -> list[str]:
    """Name them, and forget the saved list of December, so that the next try asks for it again.

    NDBC puts out the files of a month some days after it has ended, and not all at once.
    """
    december = datetime(2026, 12, 1, tzinfo=UTC)
    if weeks[-1].days[-1] < december.date():
        return []
    missing = [buoy.name for buoy in buoys if not ndbc_stations.find_file(buoy, december)]
    if missing:
        (ndbc_stations.DOWNLOADS / "stdmet_Dec/content").unlink()
    return missing


def _has_lower_vector_error(hours: Hours) -> bool:
    return _vector_error_kn(hours, OTHER) < _vector_error_kn(hours, BEST)


def _check_correction(
    program: Path,
    region: Region,
    weeks: list[Group],
    stations: list[Station],
    corrections: Corrections,
) -> None:
    print(f"\n{region.title}")
    with tempfile.TemporaryDirectory() as folder:

        def files_of(_week: Group, day: date) -> dict[str, list[Path]]:
            raw = forecast_path(region, day, "HRRR")
            if not raw.exists():
                print(f"{day} has no HRRR")
                return {}
            corrected = Path(folder) / f"{day}.wind"
            corrected.write_bytes(correct_wind_file(raw.read_bytes(), corrections, is_past=False))
            return {"HRRR": [raw], CORRECTED: [corrected]}

        hours = _read_forecasts(program, weeks, stations, files_of)
    print()
    is_lower = _report_correction("All stations", hours)
    is_lower_in = [
        _report_correction(week.name, hours.only(hours.block == number))
        for number, week in enumerate(weeks)
        if (hours.block == number).any()
    ]
    _report_correction("On the water", hours.only(hours.on_the_water()))
    _report_correction("On the shore", hours.only(~hours.on_the_water()))
    count = len(np.unique(hours.station))
    if count < FEWEST_STATIONS or len(is_lower_in) < len(SAILED_WEEKS):
        answer = "cannot tell"
    else:
        answer = "yes" if is_lower and sum(is_lower_in) >= FEWEST_BETTER_WEEKS else "no"
    print(f"{count} stations, lower in {sum(is_lower_in)} of {len(is_lower_in)} weeks: {answer}")


def _report_correction(title: str, hours: Hours) -> bool:
    """Print the errors without and with the correction, and return whether they are lower."""
    vector_kn, corrected_vector_kn = (_vector_error_kn(hours, name) for name in hours.models)
    speed_kn, corrected_speed_kn = (_mean_speed_error_kn(hours, name) for name in hours.models)
    print(
        f"{title:12} {len(hours.station):6} hours, "
        f"vector {vector_kn:.2f} kn, {corrected_vector_kn:.2f} corrected, "
        f"speed {speed_kn:+.2f} kn, {corrected_speed_kn:+.2f} corrected"
    )
    # A correction that only turns the wind leaves its speed as it was, apart from rounding.
    is_speed_fine = abs(corrected_speed_kn - speed_kn) < ROUNDING_KN or abs(
        corrected_speed_kn
    ) < abs(speed_kn)
    return corrected_vector_kn < vector_kn and is_speed_fine


def _read_forecasts(
    program: Path,
    weeks: list[Group],
    stations: list[Station],
    files_of: FilesOf,
) -> Hours:
    """Read the hours after each departure. A day for which files_of has no files is left out."""
    parts = []
    ahead = range(HOURS_AHEAD_AT_DEPARTURE, HOURS_AHEAD[-1] + 1)
    for number, week in enumerate(weeks):
        for day in week.days:
            files = files_of(week, day)
            if not files:
                continue
            first = int(departure(day, 0).timestamp())
            times = range(first, first + len(ahead) * HOUR_S, HOUR_S)
            for station in stations:
                hours = _read_hours(program, files, station, times)
                # Forecasts of one week follow the same weather, so whole weeks are drawn.
                block = np.full(len(times), number)
                parts.append(replace(hours, block=block, hours_ahead=np.array(ahead)))
    return _same_hours(_join(parts))


def _all_exist(files: dict[str, list[Path]]) -> bool:
    return all(file.exists() for paths in files.values() for file in paths)


def _stations(region: Region) -> Iterator[Station]:
    south, west, north, east = region.box
    for station in ndbc_stations.read_stations():
        is_inside = south <= station.lat_deg <= north and west <= station.lon_deg <= east
        if not is_inside or station.name in NOT_ON_THE_LAKE:
            continue
        if reason := ndbc_stations.reason_to_leave_out(station):
            print(f"Without {station.name}: {reason}")
        else:
            yield station


def _read_hours(
    program: Path, files: dict[str, list[Path]], station: Station, times: range
) -> Hours:
    """Hours without a usable measurement are left out later, because their wind is NaN."""
    measured = _measured_kn(station, list(times))
    if not station.name.isdigit() and station.name != CRIB:
        measured[:, ~_comes_over_water(station, measured)] = np.nan
    nothing = np.zeros(len(times), dtype=np.int64)
    models = {name: _model_kn(program, paths, station, times) for name, paths in files.items()}
    return Hours(np.full(len(times), station.name), nothing, nothing, measured, models)


def _same_hours(hours: Hours) -> Hours:
    """Keep the hours in which every source has wind, and say how many go for each reason."""
    measured = hours.only(~np.isnan(hours.measured).any(axis=0))
    has_wind = {model: ~np.isnan(wind).any(axis=0) for model, wind in measured.models.items()}
    has_all = np.logical_and.reduce(list(has_wind.values()))
    print(f"{len(has_all)} measured station hours, {np.sum(~has_all)} left out for all sources:")
    for model, found in has_wind.items():
        print(f"  {np.sum(~found)} without wind from {model}")
    return measured.only(has_all)


def _measured_kn(station: Station, times_unix_s: list[int]) -> FloatArray:
    """Return the wind at 10 m, brought there in the same way as on the site."""
    if station.sensor_height_m is None:
        raise ValueError(f"Nobody knows how high the wind sensor of {station.name} is.")
    # With this height the readings come back as they were measured.
    as_measured = replace(station, sensor_height_m=MODEL_HEIGHT_M)
    factor = factor_to_10_m(station.sensor_height_m) * KN_PER_M_PER_S
    return factor * ndbc_stations.read_wind(as_measured, times_unix_s)


def _model_kn(program: Path, files: list[Path], station: Station, times: range) -> FloatArray:
    """With more than one file it is the wind that the site builds from them, the best one first."""
    if not all(file.exists() for file in files):
        return np.full((2, len(times)), np.nan)
    asked = "".join(f"{station.lat_deg},{station.lon_deg},{time_s}\n" for time_s in times)
    answer = subprocess.run(
        [program, "sample-wind", *files], input=asked, capture_output=True, text=True, check=True
    )
    rows = [line.split(",")[:2] if line else ("nan", "nan") for line in answer.stdout.splitlines()]
    speed_kn, from_deg = np.array(rows, dtype=float).T
    from_rad = np.radians(from_deg)
    return np.stack([-speed_kn * np.sin(from_rad), -speed_kn * np.cos(from_rad)])


def _comes_over_water(station: Station, wind: FloatArray) -> BoolArray:
    is_open = _open_directions(station)
    from_deg = np.degrees(np.arctan2(-wind[0], -wind[1]))
    direction = np.rint(np.nan_to_num(from_deg) * DIRECTIONS / 360).astype(int) % DIRECTIONS
    comes_over_water: BoolArray = is_open[direction]
    return comes_over_water


def _open_directions(station: Station) -> BoolArray:
    """Like the rule in ndbc_stations.py, but over a longer way and for each direction."""
    segments = ndbc_stations._coast_near(station.lat_deg, station.lon_deg, OPEN_WATER_NM)
    miles_per_deg_east = 60 * math.cos(math.radians(station.lat_deg))
    x = (segments[:, 0::2] - station.lon_deg) * miles_per_deg_east
    y = (segments[:, 1::2] - station.lat_deg) * 60
    is_open = np.zeros(DIRECTIONS, dtype=bool)
    for index in range(DIRECTIONS):
        angle = 2 * math.pi * index / DIRECTIONS
        east, north = math.sin(angle), math.cos(angle)
        away = ndbc_stations._miles_to_coasts(x, y, east, north)
        is_blocked = ((away > SHORE_NM) & (away < OPEN_WATER_NM)).any()
        is_open[index] = not is_blocked and not ndbc_stations._is_land(
            station.lat_deg + SHORE_NM * north / 60,
            station.lon_deg + SHORE_NM * east / miles_per_deg_east,
        )
    return is_open


def _join(parts: list[Hours]) -> Hours:
    if not parts:
        sys.exit("No open week has all its files yet.")
    return Hours(
        np.concatenate([part.station for part in parts]),
        np.concatenate([part.block for part in parts]),
        np.concatenate([part.hours_ahead for part in parts]),
        np.concatenate([part.measured for part in parts], axis=1),
        {
            model: np.concatenate([part.models[model] for part in parts], axis=1)
            for model in parts[0].models
        },
    )


def _report(title: str, hours: Hours) -> None:
    if not len(hours.station):
        return
    names = ", ".join(np.unique(hours.station))
    print(f"\n{title} ({names})")
    _report_line("all", hours)
    models = [
        wind
        for model, wind in hours.models.items()
        if model != BEST and not model.endswith(CAME_ENDING)
    ]
    speeds = [np.hypot(*wind) for wind in (hours.measured, *models)]
    middle_kn = np.mean(speeds, axis=0)
    for low_kn, high_kn in pairwise(SPEED_CLASSES_KN):
        is_in_class = (middle_kn >= low_kn) & (middle_kn < high_kn)
        name = f"{low_kn} kn or more" if high_kn == math.inf else f"{low_kn} to {high_kn} kn"
        _report_line(name, hours.only(is_in_class))


def _report_each_station(hours: Hours) -> None:
    print("\nEach station")
    for name in np.unique(hours.station):
        _report_line(str(name), hours.only(hours.station == name))


def _report_line(title: str, hours: Hours) -> None:
    """Print the mean speed error with its range, in percent too, and the vector error."""
    count = len(hours.station)
    if count < FEWEST_HOURS:
        print(f"  {title:12} {count:5} hours, too few")
        return
    measured_kn = np.hypot(*hours.measured)
    line = f"  {title:12} {count:5} hours, measured {measured_kn.mean():4.1f} kn"
    for model, wind in hours.models.items():
        errors_kn = np.hypot(*wind) - measured_kn
        percent = 100 * errors_kn.mean() / measured_kn.mean()
        line += (
            f" | {model} {errors_kn.mean():+.1f} kn{_range_of_mean(errors_kn, hours.block)}, "
            f"{percent:+.0f} %, vector {_vector_error_kn(hours, model):.1f}"
        )
    print(line)


def _vector_error_kn(hours: Hours, model: str) -> float:
    return math.sqrt(np.mean(np.sum((hours.models[model] - hours.measured) ** 2, axis=0)))


def _mean_speed_error_kn(hours: Hours, model: str) -> float:
    return float(np.mean(np.hypot(*hours.models[model]) - np.hypot(*hours.measured)))


def _range_of_mean(values: FloatArray, blocks: NDArray[np.int64]) -> str:
    """Return where 9 in 10 means lie if whole blocks are drawn again and again.

    Hours next to each other are not independent, so drawing single hours would promise too much.
    """
    _, block = np.unique(blocks, return_inverse=True)
    sums, counts = np.bincount(block, weights=values), np.bincount(block)
    if len(counts) < FEWEST_BLOCKS:
        return ""
    drawn = np.random.default_rng(0).integers(len(counts), size=(DRAWS, len(counts)))
    means = sums[drawn].sum(axis=1) / counts[drawn].sum(axis=1)
    low, high = np.percentile(means, RANGE_PERCENT)
    return f" ({low:+.1f} to {high:+.1f})"


if __name__ == "__main__":
    main()
