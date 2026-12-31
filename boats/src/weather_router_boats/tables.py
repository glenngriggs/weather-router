"""Writes the boat speed tables that the router reads."""

import json
from itertools import pairwise
from pathlib import Path
from typing import Any

import numpy as np

from weather_router_boats.balance import SetNumbers, boat_speeds
from weather_router_boats.boat import Boat
from weather_router_boats.sails import Array
from weather_router_boats.waves import PERIODS_S, extra_time_per_m2

WINDS_KN = [4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 25, 30, 35]
"""Close together where a change of sail makes the speed jump."""
FINE_ANGLES_DEG = np.arange(30.0, 181.0, 2.5)
ANGLE_STEP_DEG = 5
SAIL_CHANGE_COST_S = 60.0
"""What a change of sails takes from the way made good. A guess without a source."""

type Row = dict[str, Any]


def speed_rows(boat: Boat, share: float = 1) -> list[Row]:
    """The table of a boat, with its best upwind and downwind angles added.

    Broad reaching speeds of multihulls can drop by a third within 5 degrees. On the slow side
    a big spinnaker presses the bows down too much at any speed, while the boat can still carry
    it further from the wind. The router then sails around the slow angles.
    """
    rows: list[Row] = []
    for wind_kn in WINDS_KN:
        fastest = boat_speeds(boat, wind_kn, FINE_ANGLES_DEG)
        knots = share * fastest.knots
        upwind, downwind = FINE_ANGLES_DEG < 80, FINE_ANGLES_DEG > 100
        if not (knots[upwind].any() and knots[downwind].any()):
            # The boat can no longer sail both ways in this wind. The router keeps the last row.
            break
        rows.append(_row(wind_kn, knots, fastest.sail_set))
    return rows


def _row(wind_kn: float, knots: Array, sail_set: SetNumbers) -> Row:
    toward_wind = knots * np.cos(np.radians(FINE_ANGLES_DEG))
    upwind, downwind = int(toward_wind.argmax()), int(toward_wind.argmin())
    kept = FINE_ANGLES_DEG % ANGLE_STEP_DEG == 0
    kept[:upwind] = False
    kept[[upwind, downwind]] = True
    # In a storm there are angles that no sail set can hold.
    kept &= knots > 0
    no_sails_deg = [
        [float(first), float(last)]
        for first, last in pairwise(FINE_ANGLES_DEG[kept])
        if (knots[(first < FINE_ANGLES_DEG) & (last > FINE_ANGLES_DEG)] == 0).any()
    ]
    return {
        "wind_kn": wind_kn,
        "angles_deg": FINE_ANGLES_DEG[kept].tolist(),
        "speeds_kn": [round(float(value), 2) for value in knots[kept]],
        "sail_sets": sail_set[kept].tolist(),
        "no_sails_deg": no_sails_deg,
    }


def write_table(path: Path, name: str, boat: Boat, tack_cost_s: float, share: float = 1) -> None:
    """Share makes every speed higher or lower."""
    content = {
        "name": name,
        "tack_cost_s": tack_cost_s,
        "gybe_cost_s": tack_cost_s,
        "sail_change_cost_s": SAIL_CHANGE_COST_S,
        "sail_sets": [sails.name for sails in boat.sail_sets],
        "speeds": speed_rows(boat, share),
        "wave_drag": {"periods_s": PERIODS_S, "extra_time_per_m2": extra_time_per_m2(boat)},
    }
    path.write_text(json.dumps(content, indent=1) + "\n")
