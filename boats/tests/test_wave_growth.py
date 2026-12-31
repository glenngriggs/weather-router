"""The wave formulas of the race tools, which are scripts and not a package."""

import runpy
from pathlib import Path

import numpy as np
import pytest

TOOLS = Path(__file__).parents[1] / "races/tools"
GROWTH = runpy.run_path(str(TOOLS / "wave_growth.py"))
grow, local_waves = GROWTH["grow"], GROWTH["local_waves"]

FAR_M = 500_000.0
DAY_S = 86_400.0


def test_waves_after_a_short_fetch_match_the_manual() -> None:
    # Worked out by hand from equation II-2-36 for 10 m/s over 10 km: a friction speed of
    # 0.381 m/s and a fetch without units of 6.77e5.
    height_m, period_s = grow(np.array([10.0]), np.array([10_000.0]), DAY_S)
    assert height_m[0] == pytest.approx(0.502, abs=0.005)
    assert period_s[0] == pytest.approx(2.22, abs=0.02)


def test_a_short_blow_raises_less_than_a_long_one() -> None:
    wind, fetch = np.array([10.0]), np.array([FAR_M])
    assert grow(wind, fetch, 3600.0)[0] < grow(wind, fetch, DAY_S)[0]


def test_waves_run_with_the_wind_and_the_fetch_is_measured_upwind() -> None:
    # Open water only to the west, and wind from the west.
    fetches = np.full((1, 36), 1000.0)
    fetches[0, 27] = FAR_M
    from_west, still = np.full((3, 1), 10.0), np.zeros((3, 1))
    height, _, east, north = local_waves(from_west, still, fetches)
    assert east[-1, 0] == pytest.approx(height[-1, 0])
    assert north[-1, 0] == pytest.approx(0, abs=1e-9)
    sheltered, *_ = local_waves(-from_west, still, fetches)
    assert height[-1, 0] > 5 * sheltered[-1, 0]


def test_waves_outlast_a_wind_that_stops() -> None:
    wind = np.concatenate([np.full(12, 10.0), np.zeros(30)])[:, np.newaxis]
    height, *_ = local_waves(wind, np.zeros_like(wind), np.full((1, 36), FAR_M))
    assert height[11, 0] > height[14, 0] > 0
    assert height[-1, 0] < 0.01
