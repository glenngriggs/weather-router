"""The weather-router-backtest command."""

import argparse
import json
import sys
from dataclasses import asdict
from pathlib import Path

from weather_router_backtest.forecast_jobs import coastal_current_jobs, forecast_jobs
from weather_router_backtest.past_weather import came_files, older_hrrr_files, save_all
from weather_router_backtest.plan import groups_named, read_plan
from weather_router_backtest.report import report
from weather_router_backtest.run import PROGRAM, HeldBackError, run_groups


def main() -> None:
    arguments = _parse_arguments()
    arguments.command(arguments)


def _forecast_jobs(arguments: argparse.Namespace) -> None:
    plan = read_plan()
    is_coastal = arguments.kind == "coastal-current"
    jobs = coastal_current_jobs(plan) if is_coastal else forecast_jobs(plan, arguments.kind)
    for job in jobs:
        print(json.dumps(asdict(job)))


def _fetch_past(arguments: argparse.Namespace) -> None:
    files = came_files if arguments.kind == "came" else older_hrrr_files
    plan = read_plan()
    failures = save_all(files(plan, groups_named(plan, arguments.group)))
    print(f"Done, with {failures} failures.")
    sys.exit(1 if failures else 0)


def _run(arguments: argparse.Namespace) -> None:
    try:
        run_groups(
            read_plan(),
            arguments.group,
            arguments.held_back,
            # The run starts it from another folder.
            arguments.program.resolve(),
            arguments.processes,
            arguments.corrected,
        )
    except (HeldBackError, ValueError) as error:
        sys.exit(str(error))


def _report(arguments: argparse.Namespace) -> None:
    print(report(read_plan(), arguments.held_back, arguments.corrected), end="")


def _parse_arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="weather-router-backtest")
    commands = parser.add_subparsers(required=True)
    jobs = commands.add_parser(
        "forecast-jobs", help="list the forecasts to save, for fetchForecasts.ts"
    )
    jobs.set_defaults(command=_forecast_jobs)
    jobs.add_argument(
        "kind",
        choices=("recent", "ensemble", "coastal-current"),
        help="wind, waves and global current that are deleted soon, all members of the ensemble, "
        "or the current of NOAA's coastal models",
    )
    past = commands.add_parser("fetch-past", help="download the wind of days that are over")
    past.set_defaults(command=_fetch_past)
    past.add_argument(
        "kind",
        choices=("came", "older-hrrr"),
        help="the wind that really came, or the HRRR forecasts of the older days",
    )
    past.add_argument("group", nargs="*", help="first day of a week or month. All if left out")
    run = commands.add_parser("run", help="route and sail the passages, one file for each day")
    run.set_defaults(command=_run)
    run.add_argument("group", nargs="*", help="first day of a week or month. All if left out")
    run.add_argument(
        "--held-back", action="store_true", help="use the days that are kept for the end"
    )
    run.add_argument("--program", type=Path, default=PROGRAM)
    run.add_argument(
        "--processes", type=int, default=1, help="how many days to work on side by side"
    )
    tables = commands.add_parser("report", help="print the tables of all results so far")
    tables.set_defaults(command=_report)
    tables.add_argument(
        "--held-back", action="store_true", help="only the days that are kept for the end"
    )
    for command in (run, tables):
        command.add_argument(
            "--corrected",
            action="store_true",
            help="plan with HRRR as the site corrects it, and keep these results apart",
        )
    return parser.parse_args()
