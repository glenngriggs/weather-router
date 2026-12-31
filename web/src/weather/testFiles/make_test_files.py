# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy==2.6.0", "omfiles==1.2.0"]
# ///
"""Writes the small .om files for openMeteoReader.test.ts.

Run it with: uv run make_test_files.py
They have the same layout as the files in the Open-Meteo bucket, on a grid of 6 x 12 points.
The value at each point tells its hour, row and column: 10 * hour + row + column / 100.
Directions are 90 * hour + 30 * row, and the first point of the last row has none.
"""

from pathlib import Path

import numpy as np
from omfiles import OmFileWriter

FOLDER = Path(__file__).parent
RUN_TIME_UNIX_S = 1798632000  # 2026-12-30 12:00 UTC
SECONDS_PER_HOUR = 3600
ROWS, COLUMNS = 6, 12


def values_at(hours: list[int]) -> np.ndarray:
    row, column, hour = np.meshgrid(np.arange(ROWS), np.arange(COLUMNS), hours, indexing="ij")
    return (10 * hour + row + column / 100).astype(np.float32)


def directions_at(hours: list[int]) -> np.ndarray:
    row, column, hour = np.meshgrid(np.arange(ROWS), np.arange(COLUMNS), hours, indexing="ij")
    directions = (90 * hour + 30 * row).astype(np.float32)
    directions[(row == ROWS - 1) & (column == 0)] = np.nan
    return directions


def write(name: str, values: np.ndarray, hours: list[int], unit: str = "m/s") -> None:
    times = np.array([RUN_TIME_UNIX_S + hour * SECONDS_PER_HOUR for hour in hours], dtype=np.int64)
    writer = OmFileWriter(str(FOLDER / f"{name}.om"))
    children = [
        writer.write_scalar(unit, name="unit"),
        writer.write_array(times, chunks=[len(hours)], name="time"),
    ]
    root = writer.write_array(
        values, chunks=[1, 4, len(hours)], scale_factor=100, name="", children=children
    )
    writer.close(root)


all_hours = [0, 1, 2]
write("u", values_at(all_hours), all_hours)
write("u_uploaded_again", values_at(all_hours) + 1, all_hours)
write("u_in_knots", values_at(all_hours), all_hours, unit="kn")
write("v", -values_at(all_hours), all_hours)
write("v_without_hour_2", -values_at([0, 1]), [0, 1])
write("gust", values_at([1, 2]) + 50, [1, 2])
write("direction", directions_at(all_hours), all_hours, unit="°")
write("height", values_at(all_hours), all_hours, unit="m")
write("period", values_at(all_hours) + 5, all_hours, unit="s")
