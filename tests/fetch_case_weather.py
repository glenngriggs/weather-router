"""Downloads the forecasts of the real weather cases, so that everyone tests on the same ones.

Run from the repo root: uv run --project weather python tests/fetch_case_weather.py
The files are too large for git. They go to tests/weather/ and are only fetched once.
"""

import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

TESTS = Path(__file__).parent
# More at once made the weather servers refuse some requests.
DOWNLOADS_AT_ONCE = 3


def fetch_command(wind: dict[str, object], out: Path) -> list[str]:
    box = [str(edge) for edge in wind["box"]]  # type: ignore[attr-defined]
    return [
        "weather-router-wind",
        "fetch",
        *("--model", str(wind["model"])),
        *("--run", str(wind["run"])),
        *("--hours", str(wind["hours"])),
        *("--box", *box),
        *("--out", str(out)),
    ]


def main() -> None:
    commands = []
    for case_file in sorted((TESTS / "cases").glob("*.json")):
        for wind in json.loads(case_file.read_text())["wind"]:
            out = TESTS / "weather" / case_file.stem / f"{wind['model']}.wind"
            if not out.exists():
                out.parent.mkdir(parents=True, exist_ok=True)
                commands.append(fetch_command(wind, out))
    with ThreadPoolExecutor(DOWNLOADS_AT_ONCE) as pool:
        for finished in pool.map(lambda command: subprocess.run(command, check=False), commands):
            finished.check_returncode()


if __name__ == "__main__":
    main()
