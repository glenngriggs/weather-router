"""Force of the sails and the wind drag of the boat.

The sail forces follow G. S. Hazen, "A model of sail aerodynamics for diverse rig types",
1980, with the numbers printed in the thesis of P. Teixeira, Lisbon 2023:
https://fenix.tecnico.ulisboa.pt/downloadFile/3378094857519920/Thesis_Pedro_Teixeira_104081_V3.pdf
"""

from dataclasses import dataclass

import numpy as np

from weather_router_boats.boat import Boat, Headsail, SailSet

type Array = np.ndarray[tuple[int, ...], np.dtype[np.float64]]

ANGLES_DEG = np.array([0.0, 20.0, 27.0, 50.0, 80.0, 100.0, 180.0])
"""To the apparent wind.

Hazen starts at 27 degrees. The lift at 20 degrees was measured at full scale on the boat
Fujin: Masuyama 2012, figure 13, https://cdn.intechopen.com/pdfs/28969.pdf
"""
CLOSE_LIFT = [0.0, 0.9, 1.5]
CLOSE_DRAG = [0.02, 0.02, 0.02]
SOFT_SAIL = (
    np.array([*CLOSE_LIFT, 1.5, 0.95, 0.85, 0.0]),
    np.array([*CLOSE_DRAG, 0.15, 0.8, 1.0, 0.9]),
)
"""Hazen's mainsail. A jib on the wide beam of a multihull is taken to pull just as well.

Hazen's own jib loses its pull at 50 degrees, which fits a sheet on a short track. With it
the speeds that builders publish for multihulls came out 20 percent too low.
"""
NARROW_JIB = (
    np.array([*CLOSE_LIFT, 0.5, 0.3, 0.0, 0.0]),
    np.array([*CLOSE_DRAG, 0.25, 0.15, 0.0, 0.0]),
)
REACHER = (
    np.array([*CLOSE_LIFT, 1.5, 1.0, 0.85, 0.0]),
    np.array([*CLOSE_DRAG, 0.25, 0.9, 1.2, 0.66]),
)
SPINNAKER = (
    np.array([0.0, 0.0, 0.0, 1.5, 1.0, 0.85, 0.0]),
    np.array([0.1, 0.1, 0.1, 0.25, 0.9, 1.2, 0.66]),
)
SEPARATION_DRAG = 0.005
"""Grows with the square of the lift."""
WINDAGE_FACTOR = 1.13
"""Hazen's drag of the hull and the mast for each square meter that faces the wind."""
HULL_WINDAGE = 0.65
"""Of the box around the hulls and beams, the share that catches wind. Our own estimate."""
FIXED_MAST_WIDTH = 0.012
"""Of the mast height. Our own estimate. A mast that turns becomes a part of the sail."""
MAIN_CENTER = 0.42
"""Height of the center of the mainsail over its hoist. A bit more than Hazen's 0.39 for a
triangle, because these sails have a wide top."""
JIB_CENTER = 0.39
SPINNAKER_CENTER = 0.5
"""Hazen has 0.59 of the height of the forestay, which is half of the mast above deck."""
FORESTAY_HEIGHT = 0.85
"""Of the mast above deck."""
WIND_GRADIENT = 0.1
"""The wind grows with height to this power. Tables are for the wind at 10 meters."""


@dataclass(frozen=True)
class SailShape:
    """One sail set as the wind sees it."""

    area_m2: float
    center_m: float
    """Above the water."""
    aspect_height_m: float
    lift: Array
    drag: Array
    """Both by angle, for the whole set."""


def sail_shape(boat: Boat, sails: SailSet) -> SailShape:
    deck_m = boat.freeboard_m
    mast_m = boat.mast_top_m - deck_m
    # A reef takes away height more than width.
    hoist_m = (boat.mast_top_m - boat.boom_m) * (sails.main_m2 / boat.main_m2) ** 0.75
    main_center_m = boat.boom_m + MAIN_CENTER * hoist_m
    if sails.headsail is Headsail.SPINNAKER:
        head_center_m = deck_m + SPINNAKER_CENTER * mast_m
        head_lift, head_drag = SPINNAKER
    else:
        head_center_m = deck_m + JIB_CENTER * FORESTAY_HEIGHT * mast_m
        is_wide = boat.hull_spacing_m > 0
        jib = SOFT_SAIL if is_wide else NARROW_JIB
        head_lift, head_drag = REACHER if sails.headsail is Headsail.REACHER else jib
    area_m2 = sails.main_m2 + sails.headsail_m2
    main_share = sails.main_m2 / area_m2
    head_share = 1 - main_share
    top_m = max(boat.boom_m + hoist_m, deck_m + FORESTAY_HEIGHT * mast_m * (head_share > 0))
    return SailShape(
        area_m2=area_m2,
        center_m=main_share * main_center_m + head_share * head_center_m,
        aspect_height_m=1.1 * top_m,
        lift=main_share * SOFT_SAIL[0] + head_share * head_lift,
        drag=main_share * SOFT_SAIL[1] + head_share * head_drag,
    )


def windage_m2(boat: Boat) -> float:
    """Drag area of the hulls, the beams between them and the mast."""
    mast_width_m = 0.0 if boat.mast_rotates else FIXED_MAST_WIDTH * boat.mast_top_m
    hulls_m2 = HULL_WINDAGE * boat.beam_m * boat.freeboard_m
    return WINDAGE_FACTOR * (hulls_m2 + mast_width_m * (boat.mast_top_m - boat.freeboard_m))


def least_flat(angle_deg: Array, sails: SailSet) -> Array:
    """How far the sheets can be eased to lose force before the sail shakes or collapses.

    Wolfson Unit, "Off-wind sail performance prediction and optimisation", 2010, and
    B. Deakin, "Model tests to study capsize and stability of sailing multihulls", 2001.
    """
    if sails.headsail is Headsail.SPINNAKER:
        return np.full_like(angle_deg, 0.87)
    return np.interp(angle_deg, [30.0, 50.0, 90.0], [0.5, 0.75, 0.87])
