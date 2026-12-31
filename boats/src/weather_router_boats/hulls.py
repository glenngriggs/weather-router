"""Drag of hulls, boards and rudders in flat water."""

import numpy as np

from weather_router_boats import tank_tests
from weather_router_boats.boat import GRAVITY, WATER_DENSITY, Boat, Kind
from weather_router_boats.sails import Array

VISCOSITY = 1.19e-6
ROUGHNESS = 0.0004
"""Added to the friction of a perfectly smooth hull. A common allowance for real paint."""
FOIL_FORM = 1.25
"""Friction of a foil about 12 percent thick, compared with a flat plate."""
SPAN_SHARE = 0.95
"""A board works like a wing a little shorter than the draft."""
INTERFERENCE = 0.33
"""Two hulls side by side make waves that meet, which adds to the wave part of the drag.

This is the average of the tests for catamarans whose hulls are 0.3 to 0.4 of their length
apart, at Froude numbers of 0.3 to 0.6. Single tests go from 0.1 to 0.6. Nobody has published
it for the main hull and float of a trimaran.

It was added after the first race checks showed that the trimaran tables were too fast. The
speeds that builders publish for catamarans do not support it.
"""
SLENDER_WETTED = 2.55
"""Wetted area of a round slender hull over the root of volume times length."""


HULL_VOLUME_SHARE = 0.96
"""The keel and the rudder hold the rest of the volume. Our own estimate."""


def friction(speed: Array, length_m: float, wetted_m2: Array | float) -> Array:
    """The ITTC 1957 line."""
    reynolds = np.maximum(speed * length_m / VISCOSITY, 1e4)
    coefficient = 0.075 / (np.log10(reynolds) - 2) ** 2 + ROUGHNESS
    return 0.5 * WATER_DENSITY * speed**2 * wetted_m2 * coefficient


def two_hull_drag(speed: Array, hulls: tuple[tuple[float, Array], tuple[float, Array]]) -> Array:
    """Two hulls next to each other, each with its length and the weight it carries.

    The height of waves adds up where they meet, and their drag goes with the square of it.
    So the extra drag goes with the root of the product, and a hull that carries nothing
    adds nothing.
    """
    (friction_a, waves_a), (friction_b, waves_b) = [
        slender_hull_drag(speed, length_m, carried_kg) for length_m, carried_kg in hulls
    ]
    meeting = 2 * INTERFERENCE * np.sqrt(waves_a * waves_b)
    drag: Array = friction_a + friction_b + waves_a + waves_b + meeting
    return drag


def slender_hull_drag(speed: Array, length_m: float, carried_kg: Array) -> tuple[Array, Array]:
    """The friction and the wave drag of one hull that carries some of the weight."""
    volume = np.maximum(carried_kg, 1.0) / WATER_DENSITY
    froude = speed / np.sqrt(GRAVITY * length_m)
    percent = _read_slender_table(froude, length_m / np.cbrt(volume))
    wetted_m2 = SLENDER_WETTED * np.sqrt(volume * length_m)
    return friction(speed, length_m, wetted_m2), percent / 100 * carried_kg * GRAVITY


def _read_slender_table(froude: Array, ratio: Array) -> Array:
    rows, columns = tank_tests.SLENDER_FROUDE, tank_tests.SLENDER_LENGTH_RATIO
    table = tank_tests.SLENDER_DRAG_PERCENT
    row = np.clip(np.searchsorted(rows, froude) - 1, 0, len(rows) - 2)
    column = np.clip(np.searchsorted(columns, ratio) - 1, 0, len(columns) - 2)
    # Faster than the tests went, the last slope goes on. Below them drag dies away.
    down = np.maximum((froude - rows[row]) / (rows[row + 1] - rows[row]), 0)
    across = np.clip((ratio - columns[column]) / (columns[column + 1] - columns[column]), 0, 1)
    left = table[row, column] * (1 - down) + table[row + 1, column] * down
    right = table[row, column + 1] * (1 - down) + table[row + 1, column + 1] * down
    slow = np.minimum(froude / rows[0], 1) ** 2
    drag: Array = (left * (1 - across) + right * across) * slow
    return drag


def monohull_drag(boat: Boat, speed: Array, heel_deg: Array) -> Array:
    """The Delft series. Hull shape numbers that no brochure gives are typical ones."""
    prismatic, midship, buoyancy_center, center_ratio, waterplane = 0.55, 0.72, 0.535, 0.95, 0.68
    length_m, beam_m, draft_m = boat.length_wl_m, boat.hull_beam_wl_m, boat.hull_draft_m
    volume = boat.weight_kg / WATER_DENSITY * HULL_VOLUME_SHARE
    size = volume ** (1 / 3)
    froude = speed / np.sqrt(GRAVITY * length_m)
    shape = np.array(
        [
            buoyancy_center,
            prismatic,
            size**2 / (waterplane * length_m * beam_m),
            beam_m / length_m,
            center_ratio,
            beam_m / draft_m,
            midship,
        ]
    )
    upright = tank_tests.MONOHULL_DRAG[:, 0] + size / length_m * (
        tank_tests.MONOHULL_DRAG[:, 1:] @ shape
    )
    weight = volume * WATER_DENSITY * GRAVITY
    upright = np.maximum(upright, 0)
    residuary = weight * np.interp(froude, tank_tests.MONOHULL_FROUDE, upright)
    # Faster than the tests went, the last slope goes on.
    beyond = np.maximum(froude - tank_tests.MONOHULL_FROUDE[-1], 0)
    slope = np.diff(upright)[-1] / np.diff(tank_tests.MONOHULL_FROUDE)[-1]
    residuary = residuary + weight * max(slope, 0) * beyond

    ratio, center = beam_m / draft_m, -100 * (buoyancy_center - 0.5)
    heel_shape = np.array([1, length_m / beam_m, ratio, ratio**2, center, center**2])
    at_20_deg = heel_shape @ tank_tests.HEEL_DRAG / 1000
    heeled = weight * np.interp(froude, tank_tests.HEEL_FROUDE, at_20_deg, left=0)
    heeled = heeled * 6 * np.radians(heel_deg) ** 1.7

    wetted = (1.97 + 0.171 * ratio) * (0.65 / midship) ** (1 / 3) * np.sqrt(volume * length_m)
    change = np.array([1, ratio, ratio**2, midship]) @ tank_tests.WETTED_CHANGE
    wetted = wetted * (1 + np.interp(heel_deg, tank_tests.WETTED_HEEL_DEG, change) / 100)
    drag: Array = friction(speed, 0.7 * length_m, wetted) + residuary + np.maximum(heeled, 0)
    return drag


def foil_drag(boat: Boat, speed: Array, side_force: Array) -> Array:
    """Friction of the board and rudder, and the drag that comes with side force."""
    boards = 2 if boat.kind is Kind.CATAMARAN else 1
    wetted_m2 = 2 * (boat.board_area_m2 + boat.rudder_area_m2)
    pressure = 0.5 * WATER_DENSITY * np.maximum(speed, 0.1) ** 2
    span_m = SPAN_SHARE * boat.draft_m
    induced = side_force**2 / (boards * np.pi * span_m**2 * pressure)
    return FOIL_FORM * friction(speed, boat.board_chord_m, wetted_m2) + induced


def leeway_rad(boat: Boat, speed: Array, side_force: Array) -> Array:
    """The lift slope of Molland and Turnock, with the hull as an end plate."""
    boards = 2 if boat.kind is Kind.CATAMARAN else 1
    span_m = boat.draft_m - boat.hull_draft_m
    aspect = 2 * span_m**2 / (boat.board_area_m2 / boards)
    slope = 1.95 * np.pi / (1 + 3 / aspect)
    lifting_m2 = boat.board_area_m2 + 0.5 * boat.rudder_area_m2
    pressure = 0.5 * WATER_DENSITY * np.maximum(speed, 0.1) ** 2
    return np.minimum(side_force / (pressure * lifting_m2 * slope), np.radians(15))
