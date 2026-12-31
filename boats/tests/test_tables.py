import json
from pathlib import Path

import numpy as np
import pytest

from weather_router_boats.balance import boat_speeds
from weather_router_boats.spec_files import Weight, read_specs
from weather_router_boats.tables import FINE_ANGLES_DEG, speed_rows, write_table

F27 = read_specs("f-27").boat()
ROWS = speed_rows(F27)


def test_rows_rise_and_hold_only_speeds_above_zero() -> None:
    for row in ROWS:
        assert row["angles_deg"] == sorted(set(row["angles_deg"]))
        assert min(row["speeds_kn"]) > 0
        assert len(row["angles_deg"]) == len(row["speeds_kn"]) == len(row["sail_sets"])
    winds_kn = [row["wind_kn"] for row in ROWS]
    assert winds_kn[0] == 4 and winds_kn == sorted(winds_kn)


def test_the_first_angle_is_the_best_way_upwind() -> None:
    for row in ROWS:
        toward_wind = np.array(row["speeds_kn"]) * np.cos(np.radians(row["angles_deg"]))
        assert toward_wind[0] == pytest.approx(toward_wind.max(), abs=0.01)


def test_the_best_way_downwind_is_in_the_table() -> None:
    fine = speed_rows(F27)[3]
    downwind = -np.array(fine["speeds_kn"]) * np.cos(np.radians(fine["angles_deg"]))
    best_deg = fine["angles_deg"][int(downwind.argmax())]
    # An F-27 gybes downwind and does not run straight.
    assert 130 < best_deg < 175


def test_no_sail_is_up_in_more_wind_than_it_is_meant_for() -> None:
    loaded = read_specs("f-27").boat(Weight.LOADED)
    for row in speed_rows(loaded):
        for number in row["sail_sets"]:
            assert loaded.sail_sets[number].max_wind_kn >= row["wind_kn"]


def test_angles_that_no_sails_can_hold_are_named() -> None:
    boat = read_specs("corsair-31-1d").boat()
    in_a_gale = speed_rows(boat)[-1]
    fine = boat_speeds(boat, in_a_gale["wind_kn"], FINE_ANGLES_DEG)
    assert in_a_gale["no_sails_deg"]
    for angle, knots in zip(FINE_ANGLES_DEG, fine.knots, strict=True):
        if angle > in_a_gale["angles_deg"][0]:
            is_named = any(first < angle < last for first, last in in_a_gale["no_sails_deg"])
            assert knots > 0 or is_named
    for first, last in in_a_gale["no_sails_deg"]:
        assert first in in_a_gale["angles_deg"] and last in in_a_gale["angles_deg"]


def test_in_normal_wind_there_are_sails_for_every_angle() -> None:
    assert [row["no_sails_deg"] for row in ROWS if row["wind_kn"] <= 20] == [[]] * 9


def test_a_share_changes_all_speeds_and_nothing_else(tmp_path: Path) -> None:
    write_table(tmp_path / "slow.json", "F-27", F27, 30, share=0.9)
    slow = json.loads((tmp_path / "slow.json").read_text())
    assert slow["sail_sets"] == [sails.name for sails in F27.sail_sets]
    assert slow["speeds"][3]["sail_sets"] == ROWS[3]["sail_sets"]
    assert slow["speeds"][3]["speeds_kn"] == pytest.approx(
        [0.9 * speed for speed in ROWS[3]["speeds_kn"]], abs=0.011
    )
