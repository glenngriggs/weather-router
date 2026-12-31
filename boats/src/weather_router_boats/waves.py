"""How much waves from ahead slow a boat.

Heave and pitch come from strip theory, and the added drag from the energy of the waves that
the moving hull sends out (Gerritsma and Beukelman 1972). The simple form of those waves is an
approximation of our own, so the result is scaled to open tank tests, which are in the tests of
this module.

Near the wave length that slows a hull most, the result is within 25 percent of the tank. In
much shorter and much longer waves it is far too low, down to a fifth of the measured drag for
yachts and a quarter for a catamaran. A real sea mixes many lengths, which hides part of that.

It covers head seas only. The router lets it fall to nothing on the beam.
"""

from dataclasses import dataclass

import numpy as np

from weather_router_boats.balance import boat_speeds
from weather_router_boats.boat import GRAVITY, KNOT, WATER_DENSITY, Boat, Kind
from weather_router_boats.sails import Array

MONOHULL_SCALE = 0.33
MULTIHULL_SCALE = 0.9
SECTION_FULLNESS = 0.8
"""Area of a hull section, as a share of its beam times its draft."""
STATIONS = 161
PERIODS_S = [2.0, 2.5, 3.0, 3.5, 4.0, 5.0, 6.0, 8.0, 10.0, 14.0]
TRIAL_HEIGHT_M = 0.5
UPWIND_WINDS_KN = [10.0, 14.0, 18.0]
UPWIND_ANGLES_DEG = np.arange(40.0, 71.0, 2.5)


@dataclass(frozen=True)
class WavyHull:
    """One hull as the waves meet it."""

    length_m: float
    beam_m: float
    weight_kg: float
    turning_radius_share: float
    """Radius of gyration in pitch, as a share of the length."""
    bow_power: float = 1.8
    stern_power: float = 2.5
    transom_share: float = 0.3
    water_density: float = WATER_DENSITY

    def stations(self) -> tuple[Array, Array]:
        """Places along the hull from its middle, positive ahead, and the beam at each."""
        x = np.linspace(-self.length_m / 2, self.length_m / 2, STATIONS)
        share = np.abs(x) / (self.length_m / 2)
        bow = 1 - share**self.bow_power
        stern = 1 - (1 - self.transom_share) * share**self.stern_power
        return x, np.maximum(self.beam_m * np.where(x > 0, bow, stern), 1e-4 * self.beam_m)


def drag_per_height_squared(hull: WavyHull, speed_ms: float, period_s: float) -> float:
    """Drag in regular head waves over the square of their amplitude, in N/m2, not scaled."""
    x, beam = hull.stations()
    frequency = 2 * np.pi / period_s
    wave_number = frequency**2 / GRAVITY
    met = frequency + wave_number * speed_ms
    shape = beam * np.sqrt(beam / hull.beam_m)
    area = shape * hull.weight_kg / hull.water_density / np.trapezoid(shape, x)
    x = x - np.trapezoid(area * x, x) / np.trapezoid(area, x)
    draft = area / beam

    added_mass = np.pi / 8 * hull.water_density * beam**2
    sent_out = 2 * np.sin(np.minimum(met**2 * beam / 2 / GRAVITY, np.pi / 2))
    sent_out = sent_out * np.exp(-(met**2) * draft / GRAVITY)
    damping = hull.water_density * GRAVITY**2 * sent_out**2 / met**3
    damping = damping - speed_ms * np.gradient(added_mass, x)
    wave = np.exp(1j * wave_number * x - wave_number * draft)

    def against_water(heave: complex, pitch: complex, wave: Array) -> Array:
        speed: Array = 1j * met * heave + (1j * met * x - speed_ms) * pitch - 1j * frequency * wave
        return speed

    def force(heave: complex, pitch: complex, wave: Array) -> Array:
        velocity = against_water(heave, pitch, wave)
        slope = pitch * 1j * met + frequency * wave_number * wave
        acceleration = 1j * met * velocity - speed_ms * slope
        lift = hull.water_density * GRAVITY * beam * (heave + x * pitch - wave)
        total: Array = -lift - added_mass * acceleration - damping * velocity
        return total

    def sums(values: Array) -> Array:
        return np.array([np.trapezoid(values, x), np.trapezoid(values * x, x)])

    still = np.zeros_like(wave)
    inertia = hull.weight_kg * np.array([1, (hull.turning_radius_share * hull.length_m) ** 2])
    motion = -np.column_stack([sums(force(1, 0, still)), sums(force(0, 1, still))])
    motion = motion - np.diag(met**2 * inertia)
    heave, pitch = np.linalg.solve(motion, sums(force(0, 0, wave)))
    velocity = against_water(heave, pitch, wave)
    return float(wave_number / (2 * met) * np.trapezoid(damping * np.abs(velocity) ** 2, x))


def drag_in_sea(hull: WavyHull, speed_ms: float, height_m: float, period_s: float) -> float:
    """Average drag in N in a sea with the spectrum of Bretschneider, not scaled."""
    peak = 2 * np.pi / period_s
    frequencies = peak * np.linspace(0.6, 3.0, 49)
    spectrum = 5 / 16 * height_m**2 * peak**4 / frequencies**5
    spectrum = spectrum * np.exp(-1.25 * (peak / frequencies) ** 4)
    drags = [drag_per_height_squared(hull, speed_ms, 2 * np.pi / f) for f in frequencies]
    return float(2 * np.trapezoid(np.array(drags) * spectrum, frequencies))


def wavy_hull(boat: Boat) -> tuple[WavyHull, float]:
    """The hull that drives through the waves, and how much to scale its drag.

    A trimaran is taken to carry its weight on the main hull. No open test gives the drag of
    the floats and beams in waves, so it is missing here.
    """
    if boat.kind is Kind.MONOHULL:
        return WavyHull(boat.length_wl_m, boat.hull_beam_wl_m, boat.weight_kg, 0.22), MONOHULL_SCALE
    hulls = 2 if boat.kind is Kind.CATAMARAN else 1
    weight_kg = boat.weight_kg / hulls
    hull = WavyHull(boat.length_wl_m, 1.0, weight_kg, 0.26)
    x, beam = hull.stations()
    # The beam that floats the weight at the draft of the boat.
    shape_m = np.trapezoid(beam**1.5, x)
    beam_m = weight_kg / WATER_DENSITY / (SECTION_FULLNESS * boat.hull_draft_m * shape_m)
    return WavyHull(boat.length_wl_m, float(beam_m), weight_kg, 0.26), MULTIHULL_SCALE * hulls


def extra_time_per_m2(boat: Boat) -> list[float]:
    """For each period, the share of extra time that waves of 1 m from ahead cost.

    It is worked out for the best angle upwind, where waves come from ahead, in small waves,
    where the loss still grows with the square of the height.
    """
    hull, scale = wavy_hull(boat)
    losses = []
    for wind_kn in UPWIND_WINDS_KN:
        flat = boat_speeds(boat, wind_kn, UPWIND_ANGLES_DEG).knots
        best = int((flat * np.cos(np.radians(UPWIND_ANGLES_DEG))).argmax())
        angle = UPWIND_ANGLES_DEG[best : best + 1]
        for period_s in PERIODS_S:
            drag = scale * drag_in_sea(hull, flat[best] * KNOT, TRIAL_HEIGHT_M, period_s)
            slowed = boat_speeds(boat, wind_kn, angle, wave_drag_n=drag).knots[0]
            losses.append((flat[best] / slowed - 1) / TRIAL_HEIGHT_M**2)
    by_period = np.array(losses).reshape(len(UPWIND_WINDS_KN), len(PERIODS_S)).mean(axis=0)
    return [round(float(loss), 4) for loss in by_period]
