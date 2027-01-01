"""Writes habits.json for habits.test.ts: wind before and after the correction in Python.

Run it in the folder weather with: uv run python ../web/src/weather/testFiles/make_habits.py
Both places are far inside their region. 7 hours ahead the browser corrects in full, and the
learned correction of the West Coast has no turn there, which the browser always leaves out.
"""

import json
from dataclasses import asdict
from pathlib import Path

import numpy as np
from weather_router_wind.correction import (
    CORRECTIONS,
    correct_wind_file,
    read_corrections,
)
from weather_router_wind.wind_file import (
    Crop,
    LambertGrid,
    WindForecast,
    encode_wind_file,
    unpack,
)

OUTPUT = Path(__file__).with_name("habits.json")
RUN_TIME_UNIX_S = 1798718400  # 2026-12-31 12:00 UTC
HOURS_AHEAD = 7
HOUR_S = 3600
HRRR_GRID = LambertGrid(
    earth_radius_m=6371229,
    tangent_lat_deg=38.5,
    central_lon_deg=-97.5,
    first_lat_deg=21.138123,
    first_lon_deg=-122.719528,
    step_m=3000,
    model_rows=1059,
    model_columns=1799,
)
PLACES = {
    "Lake Michigan off Milwaukee": Crop(first_row=715, first_column=1190, rows=2, columns=4),
    "the sea off Monterey": Crop(first_row=565, first_column=150, rows=2, columns=4),
}


def example(crop: Crop, random: np.random.Generator) -> dict[str, object]:
    wind = random.uniform(-20, 20, size=(2, 1, crop.rows, crop.columns))
    wind[:, :, 0, 0] = np.nan
    time = RUN_TIME_UNIX_S + HOURS_AHEAD * HOUR_S
    raw = encode_wind_file(
        WindForecast(
            model="HRRR",
            source="",
            run_time_unix_s=RUN_TIME_UNIX_S,
            model_last_time_unix_s=time,
            valid_times_unix_s=[time],
            wind_axes="grid",
            grid=HRRR_GRID,
            crop=crop,
            wind_u_m_per_s=wind[0],
            wind_v_m_per_s=wind[1],
            gust_m_per_s=np.full(wind[0].shape, 25.0),
        )
    )
    corrections = read_corrections(CORRECTIONS / "hrrr.json")
    corrected = correct_wind_file(raw, corrections, is_past=False)
    return {
        "crop": asdict(crop),
        "raw": wind_of(raw, wind.size),
        "corrected": wind_of(corrected, wind.size),
    }


def wind_of(content: bytes, count: int) -> list[int]:
    """Return the integers of u and then those of v."""
    return np.frombuffer(unpack(content)[1], dtype="<i2")[:count].tolist()


random = np.random.default_rng(1)
examples = {name: example(crop, random) for name, crop in PLACES.items()}
OUTPUT.write_text(json.dumps({"hoursAhead": HOURS_AHEAD, "examples": examples}) + "\n")
