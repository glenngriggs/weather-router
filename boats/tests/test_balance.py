from dataclasses import replace

import numpy as np
import pytest

from weather_router_boats import balance
from weather_router_boats.balance import boat_speeds
from weather_router_boats.boat import Boat, Kind
from weather_router_boats.hulls import friction, slender_hull_drag, two_hull_drag
from weather_router_boats.published_speeds import CHECK_BOATS, J99, CheckBoat, errors
from weather_router_boats.spec_files import Board, Weight, read_specs

F27 = read_specs("f-27")


def speed(boat: Boat, wind_kn: float, angle_deg: float) -> float:
    return float(boat_speeds(boat, wind_kn, np.array([angle_deg])).knots[0])


def test_friction_follows_the_ittc_line() -> None:
    # At a Reynolds number of ten million the line gives 0.003.
    speed_ms = np.array([1e7 * 1.19e-6 / 10])
    expected = 0.5 * 1025 * speed_ms**2 * (0.003 + 0.0004)
    assert friction(speed_ms, 10, 1.0) == pytest.approx(expected)


def test_a_hull_that_carries_nothing_has_almost_no_drag() -> None:
    friction_part, waves = slender_hull_drag(np.array([5.0]), 8.0, np.array([0.0, 1500.0]))
    drag = friction_part + waves
    assert drag[0] < 0.03 * drag[1]


def test_waves_of_two_hulls_only_meet_if_both_carry_weight() -> None:
    speed_ms, weight, nothing = np.array([5.0]), np.array([1500.0]), np.array([0.0])
    friction_one, waves_one = slender_hull_drag(speed_ms, 8.0, weight)
    alone = two_hull_drag(speed_ms, ((8.0, weight), (8.0, nothing)))
    assert alone == pytest.approx(friction_one + waves_one, rel=0.03)
    together = two_hull_drag(speed_ms, ((8.0, weight), (8.0, weight)))
    assert together == pytest.approx(2 * friction_one + 2 * 1.33 * waves_one)


def test_drag_grows_with_speed_past_the_tank_tests() -> None:
    speeds = np.linspace(0.5, 14, 60)
    friction_part, waves = slender_hull_drag(speeds, 8.0, np.full(60, 1500.0))
    drag = friction_part + waves
    assert np.all(np.diff(drag) > 0)


def test_more_wind_is_faster_until_the_first_reef() -> None:
    boat = F27.boat()
    speeds = [speed(boat, wind_kn, 90) for wind_kn in (4, 6, 8, 10, 12)]
    assert speeds == sorted(speeds)


@pytest.mark.parametrize("angle_deg", [50, 90, 150])
def test_weight_slows_a_trimaran(angle_deg: float) -> None:
    light = speed(F27.boat(Weight.LIGHT), 10, angle_deg)
    loaded = speed(F27.boat(Weight.LOADED), 10, angle_deg)
    assert loaded < light


def test_a_smaller_limit_reefs_the_boat_earlier() -> None:
    boat = F27.boat()
    careful = replace(boat, limits=replace(boat.limits, lifted_share=0.3))
    assert speed(careful, 18, 60) < speed(boat, 18, 60)


def test_a_boat_that_may_not_press_its_bows_down_is_slower_on_a_broad_reach() -> None:
    boat = F27.boat()
    careful = replace(boat, limits=replace(boat.limits, bow_down_share=0.05))
    assert speed(careful, 18, 140) < speed(boat, 18, 140)


def test_a_keelboat_that_may_not_heel_is_slower_upwind() -> None:
    boat = read_specs("j-109").boat()
    careful = replace(boat, limits=replace(boat.limits, heel_deg=15.0))
    assert speed(careful, 20, 45) < speed(boat, 20, 45)


def test_board_size_changes_speed_only_a_little() -> None:
    small, large = (speed(F27.boat(board=board), 12, 60) for board in (Board.LOW, Board.HIGH))
    assert small == pytest.approx(large, rel=0.03)


def test_no_sail_set_in_a_hurricane() -> None:
    assert speed(F27.boat(), 70, 90) == 0


@pytest.mark.parametrize("check", CHECK_BOATS, ids=lambda check: check.name)
def test_published_speeds(check: CheckBoat) -> None:
    # The aim is 8 percent on average. The multihulls do not reach it, and docs/BOATS.md has
    # the errors. These limits only keep the errors we have from growing unseen.
    limits = {Kind.MONOHULL: 0.105, Kind.TRIMARAN: 0.105, Kind.CATAMARAN: 0.155}
    assert float(np.mean(np.abs(errors(check)))) < limits[check.boat.kind]


def test_the_monohulls_reach_eight_percent_together() -> None:
    monohulls = [check for check in CHECK_BOATS if check.boat.kind is Kind.MONOHULL]
    assert J99 in monohulls
    assert np.mean([np.mean(np.abs(errors(check))) for check in monohulls]) < 0.08


def test_finer_trim_steps_hardly_change_the_speeds(monkeypatch: pytest.MonkeyPatch) -> None:
    boat = read_specs("f-28").boat(Weight.LOADED)
    angles_deg = np.arange(60.0, 181.0, 5)
    knots = boat_speeds(boat, 20, angles_deg).knots
    monkeypatch.setattr(balance, "FLATNESS", np.linspace(0.5, 1, 2 * len(balance.FLATNESS) - 1))
    finer = boat_speeds(boat, 20, angles_deg).knots
    assert np.abs(finer / knots - 1).mean() < 0.002
