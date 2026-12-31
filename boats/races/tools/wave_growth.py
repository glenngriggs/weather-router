"""Waves that the local wind raises, from its speed, its fetch and how long it has blown.

The formulas are from the Coastal Engineering Manual of the US Army Corps of Engineers
(EM 1110-2-1100, part II, chapter 2, equations II-2-36 to II-2-38), for deep water. The manual
says to measure the fetch in a straight line. The waves of a narrow or shallow lake end up
smaller than this, and swell from elsewhere is not in it.
"""

import numpy as np
from numpy.typing import NDArray

FloatArray = NDArray[np.float64]

GRAVITY_M_PER_S2 = 9.81
HOUR_S = 3600.0
# The waves of now can come from the wind of the last hour or of the last day. Whichever
# mean wind raises the highest waves counts. A wind that turns has a weak mean over many
# hours, so old waves fade by themselves.
HOURS_OF_WIND = (1, 2, 3, 4, 6, 8, 12, 18, 24)
# Keeps a calm from being divided by 0.
SMALLEST_WIND_M_PER_S = 0.1


def grow(
    wind_m_per_s: FloatArray, fetch_m: FloatArray, blowing_s: float
) -> tuple[FloatArray, FloatArray]:
    """Return the significant height in m and the peak period in s."""
    wind = np.maximum(wind_m_per_s, SMALLEST_WIND_M_PER_S)
    friction = wind * np.sqrt(0.001 * (1.1 + 0.035 * wind))
    # A short blow raises the same waves as a short fetch.
    fetch_of_time = 5.23e-3 * (GRAVITY_M_PER_S2 * blowing_s / friction) ** 1.5
    fetch = np.minimum(GRAVITY_M_PER_S2 * fetch_m / friction**2, fetch_of_time)
    height = np.minimum(4.13e-2 * np.sqrt(fetch), 2.115e2) * friction**2 / GRAVITY_M_PER_S2
    period = np.minimum(0.651 * np.cbrt(fetch), 2.398e2) * friction / GRAVITY_M_PER_S2
    return height, period


def local_waves(
    east_m_per_s: FloatArray, north_m_per_s: FloatArray, fetches_m: FloatArray
) -> tuple[FloatArray, FloatArray, FloatArray, FloatArray]:
    """Return height, peak period, and the height as an arrow to the east and north.

    The wind is time, place with one hour between times, and says where the wind goes. The
    fetches are place, direction, clockwise from north. The wind before the first hour is
    taken to be that of the first hour.
    """
    longest = max(HOURS_OF_WIND)
    winds = np.stack([east_m_per_s, north_m_per_s])
    before = np.repeat(winds[:, :1], longest, axis=1)
    sums = np.concatenate([before, winds], axis=1).cumsum(axis=1)
    waves = np.zeros((4, *east_m_per_s.shape))
    for hours in HOURS_OF_WIND:
        mean = (sums[:, longest:] - sums[:, longest - hours : -hours]) / hours
        speed = np.hypot(*mean)
        fetch_m = _fetch_upwind(mean, fetches_m)
        height, period = grow(speed, fetch_m, hours * HOUR_S)
        way = mean / np.maximum(speed, SMALLEST_WIND_M_PER_S)
        is_higher = height > waves[0]
        waves = np.where(is_higher, np.stack([height, period, *(height * way)]), waves)
    return waves[0], waves[1], waves[2], waves[3]


def _fetch_upwind(wind: FloatArray, fetches_m: FloatArray) -> FloatArray:
    """Return the fetch at each time and place, between the two nearest directions."""
    directions = fetches_m.shape[1]
    from_turns = np.arctan2(-wind[0], -wind[1]) / (2 * np.pi) % 1 * directions
    lower = np.floor(from_turns).astype(int) % directions
    share = from_turns - np.floor(from_turns)
    place = np.arange(fetches_m.shape[0])
    fetch: FloatArray = (
        fetches_m[place, lower] * (1 - share) + fetches_m[place, (lower + 1) % directions] * share
    )
    return fetch
