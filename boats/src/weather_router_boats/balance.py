"""Finds the speed at which the pull of the sails and the drag of the boat are equal."""

from dataclasses import dataclass

import numpy as np

from weather_router_boats.boat import (
    AIR_DENSITY,
    GRAVITY,
    KNOT,
    WATER_DENSITY,
    Boat,
    Kind,
    SailSet,
)
from weather_router_boats.hulls import foil_drag, leeway_rad, monohull_drag, two_hull_drag
from weather_router_boats.sails import (
    ANGLES_DEG,
    SEPARATION_DRAG,
    WIND_GRADIENT,
    Array,
    least_flat,
    sail_shape,
    windage_m2,
)

SPEEDS_KN = np.arange(0.4, 36.0, 0.2)
FLATNESS = np.linspace(0.5, 1.0, 41)
"""How much of its full force a sail makes with the sheets eased. Half as many steps make single
speeds up to a quarter too low, twice as many change the speeds by 0.05 percent on average."""
ROUNDS = 6
"""Heel and leeway depend on the sail force, and the other way round."""

# These describe a usual hull. They are our own estimates, not numbers from a source.
SIDE_FORCE_DEPTH = 0.4
"""Where the water pushes back on the board, as a share of the draft."""
CREW_ARM = 0.45
"""How far to windward the crew sits, as a share of the beam."""
LARGEST_HEEL_DEG = 45.0
"""The stability formula is for small angles and means nothing beyond this."""
WATERPLANE_INERTIA = 0.04
"""Of the waterline, as a share of length times beam cubed."""
BUOYANCY_DEPTH = 0.35
"""Middle of the volume, as a share of the depth of the hull."""
BALLAST_DEPTH = 0.8
"""Middle of the ballast, as a share of the draft."""
REST_HEIGHT = 0.45
"""Middle of all other weight, as a share of the freeboard."""


type SetNumbers = np.ndarray[tuple[int], np.dtype[np.int64]]
"""For each angle, the place of the fastest sail set in the list of the boat."""


@dataclass(frozen=True)
class Speeds:
    knots: Array
    """By angle."""
    sail_set: SetNumbers


def boat_speeds(boat: Boat, wind_kn: float, angles_deg: Array, wave_drag_n: float = 0.0) -> Speeds:
    """The fastest speed at each true wind angle, over all sail sets."""
    spare = np.stack([_spare_force(boat, sails, wind_kn, angles_deg) for sails in boat.sail_sets])
    best = spare.max(axis=0) - wave_drag_n
    knots = np.zeros(len(angles_deg))
    sail_set = np.zeros(len(angles_deg), dtype=np.int64)
    for row, force in enumerate(best):
        last = _last_speed_with_pull(force)
        if last is None:
            continue
        knots[row] = SPEEDS_KN[last]
        following = force[last + 1] if last + 1 < len(force) else -np.inf
        if np.isfinite(following):
            step_kn = SPEEDS_KN[1] - SPEEDS_KN[0]
            knots[row] += step_kn * force[last] / (force[last] - following)
        sail_set[row] = int(spare[:, row, last].argmax())
    return Speeds(knots, sail_set)


def _last_speed_with_pull(force: Array) -> int | None:
    """The fastest speed the boat can hold.

    There can be two on a broad reach. A light boat then holds the faster one by heading up
    until the wind it feels comes from ahead, and bearing away with that speed. Crews of
    multihulls sail this way.
    """
    pulls = np.flatnonzero(force >= 0)
    return int(pulls[-1]) if len(pulls) else None


def _spare_force(boat: Boat, sails: SailSet, wind_kn: float, angles_deg: Array) -> Array:
    """Pull minus drag for each angle and speed, with the sheets eased as is best."""
    if wind_kn > sails.max_wind_kn:
        return np.full((len(angles_deg), len(SPEEDS_KN)), -np.inf)
    shape = sail_shape(boat, sails)
    true_wind = wind_kn * KNOT * (shape.center_m / 10) ** WIND_GRADIENT
    true_angle = np.radians(angles_deg)[:, None, None]
    speed = (SPEEDS_KN * KNOT)[None, None, :]
    flat = FLATNESS[None, :, None]
    form = (len(angles_deg), len(FLATNESS), len(SPEEDS_KN))
    heel, leeway = np.zeros(form), np.zeros(form)
    aspect = shape.aspect_height_m**2 / shape.area_m2
    lever_m = shape.center_m + SIDE_FORCE_DEPTH * boat.draft_m

    for _ in range(ROUNDS):
        ahead = speed + true_wind * np.cos(true_angle)
        across = true_wind * np.sin(true_angle) * np.cos(heel)
        pressure = 0.5 * AIR_DENSITY * (ahead**2 + across**2)
        course_angle = np.arctan2(across, ahead)
        sail_angle = np.degrees(np.maximum(course_angle - leeway, 0))
        lift = flat * np.interp(sail_angle, ANGLES_DEG, shape.lift)
        drag = np.interp(sail_angle, ANGLES_DEG, shape.drag)
        drag = drag + lift**2 * (1 / (np.pi * aspect) + SEPARATION_DRAG)
        lift_area = lift * shape.area_m2
        drag_area = drag * shape.area_m2 + windage_m2(boat)
        sine, cosine = np.sin(course_angle), np.cos(course_angle)
        drive = pressure * (lift_area * sine - drag_area * cosine)
        side = np.maximum(pressure * (lift_area * cosine + drag_area * sine), 0)
        heeling = side * lever_m
        leeway = 0.5 * leeway + 0.5 * leeway_rad(boat, speed, side)
        if boat.kind is Kind.MONOHULL:
            heel = 0.5 * heel + 0.5 * _keelboat_heel(boat, heeling)

    weight = boat.weight_kg * GRAVITY
    if boat.kind is Kind.MONOHULL:
        hull = monohull_drag(boat, speed, np.degrees(heel))
        is_safe = np.degrees(heel) <= boat.limits.heel_deg
    else:
        lifted = heeling / (weight * boat.hull_spacing_m / 2)
        hull = _multihull_drag(boat, speed, lifted)
        is_safe = lifted <= boat.limits.lifted_share
    is_safe &= drive * shape.center_m <= boat.limits.bow_down_share * weight * boat.length_wl_m
    is_safe &= flat >= least_flat(sail_angle, sails) - 1e-9
    spare = drive - hull - foil_drag(boat, speed, side)
    best: Array = np.where(is_safe, spare, -np.inf).max(axis=1)
    return best


def _multihull_drag(boat: Boat, speed: Array, lifted: Array) -> Array:
    """The more the wind pushes, the more weight moves to the leeward hull."""
    share = np.clip(lifted, 0, 1)
    if boat.kind is Kind.TRIMARAN:
        main = boat.length_wl_m, (1 - share) * boat.weight_kg
        return two_hull_drag(speed, (main, (boat.float_length_m, share * boat.weight_kg)))
    leeward = boat.length_wl_m, (1 + share) / 2 * boat.weight_kg
    return two_hull_drag(speed, (leeward, (boat.length_wl_m, (1 - share) / 2 * boat.weight_kg)))


def _keelboat_heel(boat: Boat, heeling: Array) -> Array:
    crew = boat.crew_kg * GRAVITY * CREW_ARM * boat.beam_m
    arm = keelboat_stability_m(boat)
    sine = np.maximum(heeling - crew, 0) / (boat.weight_kg * GRAVITY * arm)
    return np.arcsin(np.minimum(sine, np.sin(np.radians(LARGEST_HEEL_DEG))))


def keelboat_stability_m(boat: Boat) -> float:
    """Metacentric height from the main sizes, for boats without a published stability curve."""
    volume = boat.weight_kg / WATER_DENSITY
    form_m = WATERPLANE_INERTIA * boat.length_wl_m * boat.hull_beam_wl_m**3 / volume
    buoyancy_m = -BUOYANCY_DEPTH * boat.hull_draft_m
    ballast_share = boat.ballast_kg / boat.weight_kg
    ballast_m = -BALLAST_DEPTH * boat.draft_m
    rest_m = REST_HEIGHT * boat.freeboard_m
    gravity_m = ballast_share * ballast_m + (1 - ballast_share) * rest_m
    return buoyancy_m + form_m - gravity_m
