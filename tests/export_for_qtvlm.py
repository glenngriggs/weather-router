"""Writes the real weather cases as files that qtVlm can open. docs/QTVLM.md has the guide.

Run fetch_case_weather.py and a release build first, then from the repo root:
uv run --project weather python tests/export_for_qtvlm.py
"""

import json
import subprocess
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from xml.sax.saxutils import quoteattr

import numpy as np

from weather_router_wind.grib_writer import encode_wind_grib
from weather_router_wind.wind_file import FloatArray

PROGRAM = "target/release/weather-router"
TESTS = Path("tests")
OUT = TESTS / "qtvlm"
# HRRR has a point every 3 km. ECMWF has one every 0.25 degree, and these are the same points.
FINE_STEP_DEG, FINE_STEP_HOURS = 0.05, 1
COARSE_STEP_DEG, COARSE_STEP_HOURS = 0.25, 3
KNOTS_PER_M_PER_S = 3600 / 1852
HOUR_S = 3600


def wind_of(case: str, content: dict[str, Any]) -> bytes:
    """The wind as our own router sees it, with all models of the case joined."""
    sources = content["wind"]
    is_fine = any(source["model"] == "hrrr" for source in sources)
    step_deg = FINE_STEP_DEG if is_fine else COARSE_STEP_DEG
    south, west, north, east = sources[0]["box"]
    lat_deg = steps_between(south, north, step_deg)
    lon_deg = steps_between(west, east, step_deg)
    run_time = datetime.strptime(sources[0]["run"], "%Y-%m-%dT%H").replace(tzinfo=UTC)
    last_hour = max(source["hours"] for source in sources)
    hours = range(0, last_hour + 1, FINE_STEP_HOURS if is_fine else COARSE_STEP_HOURS)

    start = int(run_time.timestamp())
    places = [f"{lat:.4f},{lon:.4f}" for lat in lat_deg for lon in lon_deg]
    lines = (f"{place},{start + hour * HOUR_S}\n" for hour in hours for place in places)
    files = [str(TESTS / "weather" / case / f"{source['model']}.wind") for source in sources]
    sampled = subprocess.run(
        [PROGRAM, "sample-wind", *files],
        input="".join(lines),
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    # A place without wind has an empty line.
    rows = [line.split(",")[:2] if line else ("nan", "nan") for line in sampled.splitlines()]
    speed_kn, from_deg = np.array(rows, dtype=np.float64).T.reshape(
        2, len(hours), len(lat_deg), len(lon_deg)
    )
    speed, angle = speed_kn / KNOTS_PER_M_PER_S, np.radians(from_deg)
    return encode_wind_grib(
        run_time, hours, lat_deg, lon_deg, -speed * np.sin(angle), -speed * np.cos(angle)
    )


def steps_between(first: float, last: float, step: float) -> FloatArray:
    steps: FloatArray = first + step * np.arange(int((last - first) / step + 1e-6) + 1)
    return steps


def course_of(content: dict[str, Any]) -> str:
    """Start, marks and finish as waypoints."""
    marks = [
        mark | {"name": f"{number} {mark['name']}, leave to {mark['side']}"}
        for number, mark in enumerate(content.get("marks", []), start=1)
    ]
    points = [content["start"] | {"name": "Start"}, *marks, content["finish"] | {"name": "Finish"}]
    lines = [
        f"  <wpt lat={quoteattr(str(point['lat_deg']))} lon={quoteattr(str(point['lon_deg']))}>"
        f"<name>{point['name']}</name></wpt>\n"
        for point in points
    ]
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<gpx version="1.1" creator="Weather router" xmlns="http://www.topografix.com/GPX/1/1">\n'
        f"{''.join(lines)}</gpx>\n"
    )


def polar_of(boat: str) -> str:
    """The table in the same form as the .pol files of the site."""
    speeds = json.loads((TESTS / "boats" / f"{boat}.json").read_text())["speeds"]
    angles = speeds[0]["angles_deg"]
    if any(row["angles_deg"] != angles for row in speeds):
        raise ValueError(
            f"{boat} has other angles for each wind. Take its .pol file from the site."
        )
    rows = [
        ["TWA\\TWS", *(row["wind_kn"] for row in speeds)],
        [0, *(0 for _ in speeds)],
        *([angle, *(row["speeds_kn"][i] for row in speeds)] for i, angle in enumerate(angles)),
    ]
    return "".join("\t".join(map(str, row)) + "\n" for row in rows)


def main() -> None:
    for case_file in sorted((TESTS / "cases").glob("*.json")):
        content = json.loads(case_file.read_text())
        folder = OUT / case_file.stem
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "wind.grb2").write_bytes(wind_of(case_file.stem, content))
        (folder / "course.gpx").write_text(course_of(content))
        (folder / f"{content['boat']}.pol").write_text(polar_of(content["boat"]))
        departure = datetime.fromtimestamp(content["departure_unix_s"], UTC)
        print(f"Wrote {folder}. The boat leaves at {departure:%Y-%m-%d %H:%M} UTC.")


if __name__ == "__main__":
    main()
