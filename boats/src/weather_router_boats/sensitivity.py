"""How much the arrival time depends on the numbers that no source gives.

No builder gives the weight with crew and gear, or the size of the board. Both are tested at a
low and a high value. A boat only passes if they change the arrival time by less than 5 percent.

The wind for each reef does come from the manuals. They ask for a fifth less in gusts, so that
is tested too, but it does not count for the grade.
"""

import json
import tempfile
from collections.abc import Callable
from dataclasses import replace
from itertools import pairwise
from pathlib import Path

from weather_router_boats.boat import Boat
from weather_router_boats.races import ROOT, sail_courses
from weather_router_boats.spec_files import Board, SpecFile, Weight
from weather_router_boats.tables import write_table

PASSAGES = ("chicago-mackinac", "newport-bermuda")
VERSIONS: dict[str, Callable[[SpecFile], Boat]] = {
    "middle": lambda specs: specs.boat(),
    "light": lambda specs: specs.boat(Weight.LOW),
    "heavy": lambda specs: specs.boat(Weight.HIGH),
    "small board": lambda specs: specs.boat(board=Board.LOW),
    "large board": lambda specs: specs.boat(board=Board.HIGH),
    "early reefs": lambda specs: _with_reefs_at(specs.boat(), 0.8),
    "late reefs": lambda specs: _with_reefs_at(specs.boat(), 1.2),
}
WITHOUT_SOURCE = ("light", "heavy", "small board", "large board")


def _with_reefs_at(boat: Boat, share: float) -> Boat:
    sets = (replace(sails, max_wind_kn=share * sails.max_wind_kn) for sails in boat.sail_sets)
    return replace(boat, sail_sets=tuple(sets))


def arrival_changes(specs: SpecFile) -> dict[str, float]:
    """The largest change in passage time for each version, as a share."""
    with tempfile.TemporaryDirectory() as folder:
        tables = {name: Path(folder) / f"{number}.json" for number, name in enumerate(VERSIONS)}
        for name, version in VERSIONS.items():
            write_table(tables[name], name, version(specs), 30)
        races = [_race(table, passage) for passage in PASSAGES for table in tables.values()]
        hours = sail_courses(races)
    reasons = [value for value in hours if isinstance(value, str)]
    if reasons:
        raise RuntimeError(f"{specs.name}: {reasons[0]}")
    numbers = [value for value in hours if not isinstance(value, str)]
    changes = dict.fromkeys(list(VERSIONS)[1:], 0.0)
    for start, end in pairwise(range(0, len(numbers) + 1, len(VERSIONS))):
        middle, *others = numbers[start:end]
        for name, value in zip(changes, others, strict=True):
            changes[name] = max(changes[name], value / middle - 1, key=abs)
    return changes


def _race(table: Path, passage: str) -> str:
    case = json.loads((ROOT / "tests" / "cases" / f"{passage}.json").read_text())
    ends = [[case[end]["lat_deg"], case[end]["lon_deg"]] for end in ("start", "finish")]
    return json.dumps(
        {
            "boat": str(table),
            "wind": f"tests/weather/{passage}/ecmwf.wind",
            "start_unix_s": case["departure_unix_s"],
            "course": ends,
        }
    )
