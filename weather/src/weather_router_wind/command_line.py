"""The weather-router-wind command."""

import argparse
import sys
from datetime import UTC, datetime
from pathlib import Path

from weather_router_wind.box import Box
from weather_router_wind.correction import CORRECTIONS, correct_wind_file, read_corrections
from weather_router_wind.download import DownloadError
from weather_router_wind.ecmwf_open_data import ECMWF_0_25_DEG
from weather_router_wind.fetch import fetch_wind
from weather_router_wind.noaa_grib import HRRR, RRFS, RRFS_13_KM
from weather_router_wind.past import fetch_past_wind
from weather_router_wind.publish import publish
from weather_router_wind.runs import RunChoice, newest_complete_run
from weather_router_wind.wind_file import encode_wind_file

MODELS = {"hrrr": HRRR, "rrfs": RRFS, "rrfs13": RRFS_13_KM, "ecmwf": ECMWF_0_25_DEG}


def main() -> None:
    arguments = _parse_arguments()
    try:
        arguments.command(arguments)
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


def _fetch_past(arguments: argparse.Namespace) -> None:
    past = fetch_past_wind(arguments.first_hour, arguments.last_hour, Box(*arguments.box))
    file_bytes = encode_wind_file(past.wind)
    arguments.out.write_bytes(file_bytes)
    for hour, ahead in past.hours_ahead.items():
        print(
            f"The archive has no run from {hour:%Y-%m-%d %H:%M} UTC. "
            f"Used hour {ahead} of the run before it."
        )
    print(
        f"Wrote {arguments.out}: past HRRR wind from {arguments.first_hour:%Y-%m-%d %H:%M} UTC, "
        f"{len(past.wind.valid_times_unix_s)} times, {len(file_bytes)} bytes."
    )


def _publish(arguments: argparse.Namespace) -> None:
    publish(arguments.folder)
    print(f"Wrote {arguments.folder}.")


def _correct(arguments: argparse.Namespace) -> None:
    corrections = read_corrections(CORRECTIONS / "hrrr.json")
    for path in arguments.files:
        out = path.with_suffix(".corrected.wind")
        try:
            out.write_bytes(correct_wind_file(path.read_bytes(), corrections, arguments.past))
        except (OSError, ValueError) as error:
            sys.exit(f"Could not correct {path}. {error}")
        print(f"Wrote {out}.")


def _parse_arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="weather-router-wind")
    commands = parser.add_subparsers(required=True)
    fetch = commands.add_parser("fetch", help="download wind for one area and write a wind file")
    fetch.set_defaults(command=_fetch)
    fetch.add_argument("--model", choices=MODELS, required=True)
    _add_area_and_file(fetch)
    fetch.add_argument(
        "--hours", type=int, required=True, help="how many hours after the start of the run"
    )
    fetch.add_argument(
        "--run",
        type=_parse_hour,
        metavar="YYYY-MM-DDTHH",
        help="start of the model run in UTC. The newest complete run is used if this is left out",
    )
    past = commands.add_parser("past", help="the same from old HRRR runs, one run for each hour")
    past.set_defaults(command=_fetch_past)
    _add_area_and_file(past)
    for name in ("--first-hour", "--last-hour"):
        past.add_argument(
            name, type=_parse_hour, required=True, metavar="YYYY-MM-DDTHH", help="in UTC"
        )
    correct = commands.add_parser(
        "correct", help="take the steady habits out of HRRR wind, into FILE.corrected.wind"
    )
    correct.set_defaults(command=_correct)
    correct.add_argument("files", type=Path, nargs="+", metavar="FILE")
    kind = correct.add_mutually_exclusive_group(required=True)
    kind.add_argument("--past", action="store_true", help="files made with the past command")
    kind.add_argument("--forecast", action="store_true", help="files made with the fetch command")
    publish_command = commands.add_parser(
        "publish", help="make the files with measured wind and lake waves for the site"
    )
    publish_command.set_defaults(command=_publish)
    publish_command.add_argument("folder", type=Path, metavar="OUT_FOLDER")
    return parser.parse_args()


def _add_area_and_file(parser: argparse.ArgumentParser) -> None:
    parser.add_argument(
        "--box",
        type=float,
        nargs=4,
        required=True,
        metavar=("SOUTH", "WEST", "NORTH", "EAST"),
        help="degrees. If WEST is greater than EAST, the box crosses the date line",
    )
    parser.add_argument("--out", type=Path, required=True, metavar="FILE")


def _parse_hour(text: str) -> datetime:
    return datetime.strptime(text, "%Y-%m-%dT%H").replace(tzinfo=UTC)
