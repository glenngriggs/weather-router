"""Makes the boat speed tables and checks them against races."""

import argparse
import json
from concurrent.futures import ProcessPoolExecutor
from itertools import product
from pathlib import Path

from weather_router_boats.boat import Kind
from weather_router_boats.race_checks import check_boats, describe, for_the_site
from weather_router_boats.races import Weather, Wind, read_results
from weather_router_boats.sensitivity import arrival_changes
from weather_router_boats.spec_files import Weight, all_boat_ids, read_specs
from weather_router_boats.tables import write_table

DATA = Path(__file__).parents[2] / "data"
RACE_CHECKS = DATA.parent / "race-checks.json"
TACK_COST_S = 30.0
"""For a tack or a gybe. A guess: we found no measured time for any of these boats."""
MODEL_ERROR = {Kind.MONOHULL: 0.08, Kind.TRIMARAN: 0.10}
"""How far the model is from published speeds on average, see published_speeds.py."""
TABLES = ("light", "loaded", "low", "high")
"""Light is for racing and loaded for passages. The real speeds should lie between the low and
the high table: a heavy boat that the model makes too fast, and a light one it makes too slow."""


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    tables = commands.add_parser("tables", help="make the speed tables")
    tables.add_argument("boats", nargs="*", help="names of spec files, or none for all")
    races = commands.add_parser("races", help="compare the tables with race results")
    races.add_argument("events", nargs="*", help="names of race files, or none for all")
    races.add_argument(
        "--wind",
        choices=[wind.name.lower() for wind in Wind],
        default="buoys",
        help="how the past wind is corrected",
    )
    races.add_argument("--flat-water", action="store_true", help="leave out the waves")
    races.add_argument("--save", action="store_true", help=f"write {RACE_CHECKS.name} for the site")
    changes = commands.add_parser("sensitivity", help="test the numbers that no source gives")
    changes.add_argument("boats", nargs="*", help="names of spec files, or none for all")
    arguments = parser.parse_args()
    if arguments.command == "tables":
        _make_tables(arguments.boats or all_boat_ids())
    elif arguments.command == "sensitivity":
        for boat_id in arguments.boats or all_boat_ids():
            changes_by_name = arrival_changes(read_specs(boat_id)).items()
            print(boat_id, *(f"{name} {change:+.1%}" for name, change in changes_by_name), sep=", ")
    else:
        results = read_results(arguments.events or None)
        weather = Weather(Wind[arguments.wind.upper()], has_waves=not arguments.flat_water)
        checks = check_boats(results, DATA, weather)
        for check in checks:
            print(describe(check))
        if arguments.save:
            content = for_the_site(checks, all_boat_ids())
            RACE_CHECKS.write_text(json.dumps(content, indent=1) + "\n")


def _make_tables(boats: list[str]) -> None:
    with ProcessPoolExecutor(max_workers=8) as pool:
        for name in pool.map(_make_table, *zip(*product(boats, TABLES), strict=True)):
            print(name)


def _make_table(boat_id: str, table: str) -> str:
    specs = read_specs(boat_id)
    weight, share = {
        "light": (Weight.LIGHT, 1.0),
        "loaded": (Weight.LOADED, 1.0),
        "low": (Weight.HIGH, 1 - MODEL_ERROR[Kind(specs.content["kind"])]),
        "high": (Weight.LOW, 1 + MODEL_ERROR[Kind(specs.content["kind"])]),
    }[table]
    path = DATA / f"{boat_id}-{table}.json"
    write_table(path, specs.name, specs.boat(weight), TACK_COST_S, share)
    return path.name
