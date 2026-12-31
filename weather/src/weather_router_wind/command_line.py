"""The weather-router-wind command."""

import argparse
import sys
from datetime import UTC, datetime
from pathlib import Path

from weather_router_wind.box import Box
from weather_router_wind.download import DownloadError
from weather_router_wind.ecmwf_open_data import ECMWF_0_25_DEG
from weather_router_wind.fetch import fetch_wind
from weather_router_wind.noaa_grib import HRRR, RRFS, RRFS_13_KM
from weather_router_wind.runs import RunChoice, newest_complete_run
from weather_router_wind.wind_file import encode_wind_file

MODELS = {"hrrr": HRRR, "rrfs": RRFS, "rrfs13": RRFS_13_KM, "ecmwf": ECMWF_0_25_DEG}


def main() -> None:
    arguments = _parse_arguments()
    try:
        _fetch(arguments)
    except (DownloadError, ValueError) as error:
        sys.exit(f"Could not fetch the wind. {error}")


def _fetch(arguments: argparse.Namespace) -> None:
    model = MODELS[arguments.model]
    box = Box(*arguments.box)
    if arguments.run is None:
        choice = newest_complete_run(model, arguments.hours, datetime.now(UTC))
    else:
        choice = RunChoice(arguments.run, note=None)
    if choice.note:
        print(choice.note)
    forecast = fetch_wind(model, choice.run_time, arguments.hours, box)
    file_bytes = encode_wind_file(forecast)
    arguments.out.write_bytes(file_bytes)
    print(
        f"Wrote {arguments.out}: {model.name} run from {choice.run_time:%Y-%m-%d %H:%M} UTC, "
        f"{len(forecast.valid_times_unix_s)} times, {len(file_bytes)} bytes."
    )


def _parse_arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="weather-router-wind")
    commands = parser.add_subparsers(required=True)
    fetch = commands.add_parser("fetch", help="download wind for one area and write a wind file")
    fetch.add_argument("--model", choices=MODELS, required=True)
    fetch.add_argument(
        "--box",
        type=float,
        nargs=4,
        required=True,
        metavar=("SOUTH", "WEST", "NORTH", "EAST"),
        help="degrees. If WEST is greater than EAST, the box crosses the date line",
    )
    fetch.add_argument(
        "--hours", type=int, required=True, help="how many hours after the start of the run"
    )
    fetch.add_argument("--out", type=Path, required=True, metavar="FILE")
    fetch.add_argument(
        "--run",
        type=_parse_run_time,
        metavar="YYYY-MM-DDTHH",
        help="start of the model run in UTC. The newest complete run is used if this is left out",
    )
    return parser.parse_args()


def _parse_run_time(text: str) -> datetime:
    return datetime.strptime(text, "%Y-%m-%dT%H").replace(tzinfo=UTC)
