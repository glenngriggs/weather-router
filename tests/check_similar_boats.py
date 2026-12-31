"""Checks that boats that are nearly the same take nearly the same time.

Every case without marks is sailed there and back by boats from 6 percent slower to 6 percent
faster than one of the tables. If one of them takes much longer than the next one, the simulated
boat got stuck somewhere, as it once did for 7 hours beside a tiny patch of land. Run
fetch_case_weather.py and a release build first, then run this from the repo root:
python tests/check_similar_boats.py
"""

import json
import subprocess
import sys
import tempfile
from itertools import pairwise
from pathlib import Path

PROGRAM = "target/release/weather-router"
BOATS = ["f-31r-light", "f-31r-loaded", "corsair-36-light"]
SPEED_SHARES = [0.94, 0.96, 0.98, 1.0, 1.02, 1.04, 1.06]
MOST_CHANGE = 0.15


def write_boats(folder: Path, boat: str) -> list[str]:
    files = []
    for share in SPEED_SHARES:
        table = json.loads(Path(f"boats/data/{boat}.json").read_text())
        for row in table["speeds"]:
            row["speeds_kn"] = [speed * share for speed in row["speeds_kn"]]
        file = folder / f"{boat}-{share}.json"
        file.write_text(json.dumps(table))
        files.append(str(file))
    return files


def courses(case_file: Path) -> dict[str, dict[str, object]]:
    case = json.loads(case_file.read_text())
    # Some marks are islands. sail-courses has no side for them, so it cannot sail around them.
    if "marks" in case:
        return {}
    there = [[case[end]["lat_deg"], case[end]["lon_deg"]] for end in ("start", "finish")]
    wind = f"tests/weather/{case_file.stem}/ecmwf.wind"
    race = {"wind": wind, "start_unix_s": case["departure_unix_s"]}
    return {
        case_file.stem: {**race, "course": there},
        f"{case_file.stem} back": {**race, "course": there[::-1]},
    }


def main() -> None:
    names, lines = [], []
    with tempfile.TemporaryDirectory() as folder:
        for boat in BOATS:
            files = write_boats(Path(folder), boat)
            for case_file in sorted(Path("tests/cases").glob("*.json")):
                for name, race in courses(case_file).items():
                    names.append(f"{name}, {boat}")
                    lines += [json.dumps({**race, "boat": file}) for file in files]
        command = [PROGRAM, "sail-courses"]
        run = subprocess.run(
            command, input="\n".join(lines), check=True, capture_output=True, text=True
        )
    answers = run.stdout.splitlines()
    has_failed = False
    for index, name in enumerate(names):
        of_course = answers[index * len(SPEED_SHARES) : (index + 1) * len(SPEED_SHARES)]
        # A slow boat can still be at sea when the forecast ends.
        hours = [float(answer) for answer in of_course if answer.replace(".", "").isdigit()]
        # Each boat is compared with the next one, because a calm can hold up all the slower ones.
        changes = [max(a, b) / min(a, b) - 1 for a, b in pairwise(hours)]
        most = max(changes, default=0.0)
        has_failed |= most > MOST_CHANGE or not hours
        print(f"{name}: {' '.join(f'{hour:.1f}' for hour in hours)} h, at most {most:.1%} apart")
    if has_failed:
        sys.exit("At least one boat takes much longer than the next one.")


if __name__ == "__main__":
    main()
