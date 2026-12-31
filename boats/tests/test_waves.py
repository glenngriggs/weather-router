"""Compares the drag in waves with open tank tests. The numbers are copied as published."""

import numpy as np
import pytest

from weather_router_boats.spec_files import read_specs
from weather_router_boats.waves import (
    MONOHULL_SCALE,
    MULTIHULL_SCALE,
    PERIODS_S,
    WavyHull,
    drag_in_sea,
    drag_per_height_squared,
    extra_time_per_m2,
)

FRESH_WATER = 1000.0


TANK_PERIODS_S = [2.0, 2.5, 2.75, 3.0, 3.25, 3.5, 3.75, 4.0, 5.0]


# Yachts of 10 m at 6.5 knots, heeled 20 degrees, read off figure 15 of Binns, McRae and
# Thomas 1999. https://cmst.curtin.edu.au/wp-content/uploads/sites/4/2016/05/ches99_paper.pdf
@pytest.mark.parametrize(
    ("beam_m", "weight_kg", "measured"),
    [
        (2.654, 5100, [1820, 3460, 5180, 5020, 3290, 1700, 910, 600, 250]),
        (2.498, 4100, [1560, 2870, 5000, 3990, 2330, 1450, 790, 540, 190]),
        (2.785, 6100, [2030, 3830, 6280, 6180, 4140, 2500, 1230, 770, 250]),
    ],
)
def test_yachts_in_a_tank(beam_m: float, weight_kg: float, measured: list[float]) -> None:
    hull = WavyHull(10, beam_m, weight_kg, 0.225, water_density=FRESH_WATER)
    drags = [
        MONOHULL_SCALE * drag_per_height_squared(hull, 6.5 * 0.5144, period_s)
        for period_s in TANK_PERIODS_S
    ]
    shortest, short, *near_peak, longest = np.array(drags) / measured
    assert near_peak == pytest.approx(np.ones(6), abs=0.25)
    # The model is known to be too low here. It must not get worse, or too high.
    assert 0.15 < shortest < 1
    assert 0.45 < short < 1.25
    assert 0.3 < longest < 1


# Delft 372 catamaran model at Froude 0.7, table 5 of
# https://www.mdpi.com/2077-1312/9/5/504 . Waves of 1, 1.5 and 2 times its length.
def test_slender_catamaran_in_a_tank() -> None:
    hull = WavyHull(3, 0.24, 87.07 / 2, 0.26, 2, 3, 0.6, water_density=FRESH_WATER)
    ratios = [
        2
        * MULTIHULL_SCALE
        * drag_per_height_squared(hull, 3.797, np.sqrt(2 * np.pi * m / 9.81))
        / n
        for m, n in ((3.0, 2975), (4.5, 8907), (6.0, 4865))
    ]
    # Good where the drag is largest, and too low on both sides of it.
    assert ratios[1] == pytest.approx(1, abs=0.1)
    assert 0.25 < ratios[0] < 1
    assert 0.5 < ratios[2] < 1


def test_short_waves_cost_more_than_long_ones_of_the_same_height() -> None:
    hull = WavyHull(10, 2.654, 5100, 0.225)
    short, long = (drag_in_sea(hull, 6.5 * 0.5144, 1.0, period_s) for period_s in (4.0, 8.0))
    assert short > 5 * long


def test_waves_slow_real_boats_by_a_believable_amount() -> None:
    for boat_id in ("f-31r", "j-109"):
        loss = dict(zip(PERIODS_S, extra_time_per_m2(read_specs(boat_id).boat()), strict=True))
        assert loss[4.0] > loss[6.0] > loss[10.0] >= 0
        assert 0.02 < loss[4.0] < 0.6
        assert loss[10.0] < 0.03
