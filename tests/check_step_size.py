"""Checks that the answer does not depend on the size of the steps.

Every case is routed twice, the second time with steps and cells half the size. The arrival
must change by less than 0.5 percent. Run fetch_case_weather.py and a release build first, then
run this from the repo root: python tests/check_step_size.py
"""

import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

PROGRAM = "target/release/weather-router"
MOST_CHANGE = 0.005


def sailed_hours(case: str, finer: int) -> float:
    command = [PROGRAM, "route", case, str(finer)]
    output = subprocess.run(command, check=True, capture_output=True, text=True).stdout
    print(output, end="")
    match = re.search(r": ([\d.]+) h, .* (\d+) land crossings", output)
    if match is None or match[2] != "0":
        sys.exit(f"{case} has no clean route.")
    return float(match[1])


def main() -> None:
    cases = sorted(case_file.stem for case_file in Path("tests/cases").glob("*.json"))
    with ThreadPoolExecutor() as pool:
        normal = pool.map(lambda case: sailed_hours(case, 1), cases)
        fine = pool.map(lambda case: sailed_hours(case, 2), cases)
        changes = [abs(after / before - 1) for before, after in zip(normal, fine, strict=True)]
    for case, change in zip(cases, changes, strict=True):
        print(f"{case} changes by {change:.2%}")
    if max(changes) >= MOST_CHANGE:
        sys.exit("At least one case changes too much.")


if __name__ == "__main__":
    main()
