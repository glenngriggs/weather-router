"""Boats with published speeds, to check the speed model against.

Builders and one magazine printed these speeds. None of them come from a rating. The boats
are not ones the router offers, so the model cannot be fitted to its own answers.

Sizes marked as guessed are not in the source. They are typical for the kind of boat.
"""

from dataclasses import dataclass

import numpy as np

from weather_router_boats.balance import boat_speeds
from weather_router_boats.boat import Boat, Headsail, Kind, SailSet

NO_LIMIT_KN = 99.0


@dataclass(frozen=True)
class Point:
    wind_kn: float
    angle_deg: float
    knots: float


@dataclass(frozen=True)
class CheckBoat:
    name: str
    boat: Boat
    points: tuple[Point, ...]
    source: str


def with_reefs(
    main_m2: float, jib_m2: float, *others: tuple[Headsail, float]
) -> tuple[SailSet, ...]:
    """Full sail, two reefs and the light sails. The reef sizes are typical ones."""
    sets = [
        SailSet("full main and jib", main_m2, Headsail.JIB, jib_m2, NO_LIMIT_KN),
        SailSet("first reef and jib", 0.8 * main_m2, Headsail.JIB, jib_m2, NO_LIMIT_KN),
        SailSet("second reef and jib", 0.6 * main_m2, Headsail.JIB, 0.8 * jib_m2, NO_LIMIT_KN),
    ]
    sets += [SailSet(kind.value, main_m2, kind, area, NO_LIMIT_KN) for kind, area in others]
    return tuple(sets)


def _grid(winds: list[float], rows: dict[float, list[float | None]]) -> tuple[Point, ...]:
    return tuple(
        Point(wind, angle, knots)
        for angle, row in rows.items()
        for wind, knots in zip(winds, row, strict=True)
        if knots is not None
    )


YACHT = "https://www.yacht.de/en/"
LEOPARD = "https://www.leopardcatamarans.com/"

J99 = CheckBoat(
    "J/99",
    # Guessed: waterline, hull beam and draft, mast height, spinnaker, crew of 250 kg.
    Boat(
        kind=Kind.MONOHULL,
        weight_kg=4050,
        length_wl_m=8.7,
        beam_m=3.4,
        hull_beam_wl_m=2.5,
        hull_draft_m=0.36,
        draft_m=1.99,
        board_area_m2=1.5,
        board_chord_m=0.9,
        rudder_area_m2=0.6,
        freeboard_m=1.05,
        mast_top_m=15.5,
        boom_m=2.0,
        main_m2=32.9,
        sail_sets=with_reefs(32.9, 26.3, (Headsail.SPINNAKER, 95)),
        ballast_kg=1600,
        crew_kg=250,
    ),
    _grid([10], {40: [6.3], 60: [7.1], 90: [7.3], 120: [7.4], 150: [6.5]}),
    source=YACHT + "cruising-yachts/test-j-99-a-performance-cruiser-that-deserves-its-name/",
)
FIRST_36 = CheckBoat(
    "First 36",
    # Guessed: hull beam and draft, light sails, crew of 250 kg. Sailed in 8 to 10 knots.
    Boat(
        kind=Kind.MONOHULL,
        weight_kg=5050,
        length_wl_m=10.66,
        beam_m=3.8,
        hull_beam_wl_m=2.8,
        hull_draft_m=0.36,
        draft_m=2.25,
        board_area_m2=1.7,
        board_chord_m=0.9,
        rudder_area_m2=0.8,
        freeboard_m=1.2,
        mast_top_m=17.8,
        boom_m=2.2,
        main_m2=39.0,
        sail_sets=with_reefs(39, 36, (Headsail.REACHER, 65), (Headsail.SPINNAKER, 120)),
        ballast_kg=1500,
        crew_kg=250,
    ),
    _grid([9], {43: [6.3], 60: [7.0], 90: [7.8], 120: [8.8], 150: [7.7]}),
    source=YACHT + "cruising-yachts/first-36-europe-s-performance-cruiser-of-the-year-2023/",
)
FIRST_36_SE = CheckBoat(
    "First 36 SE",
    # Guessed: hull beam and draft, gennaker, crew of 200 kg.
    Boat(
        kind=Kind.MONOHULL,
        weight_kg=4600,
        length_wl_m=10.14,
        beam_m=3.8,
        hull_beam_wl_m=2.75,
        hull_draft_m=0.36,
        draft_m=1.95,
        board_area_m2=1.7,
        board_chord_m=0.9,
        rudder_area_m2=0.8,
        freeboard_m=1.2,
        mast_top_m=17.8,
        boom_m=2.2,
        main_m2=42.0,
        sail_sets=with_reefs(42, 38, (Headsail.SPINNAKER, 120)),
        ballast_kg=1530,
        crew_kg=200,
    ),
    _grid([12], {40: [6.3], 60: [7.5], 90: [9.1], 120: [9.3], 150: [7.7]}),
    source=YACHT
    + "yachts/cruising-yachts/"
    + "beneteau-first-36-se-a-touring-regatta-boat-in-top-form-put-to-the-test/",
)


def _leopard(
    weight_kg: float,
    length_m: float,
    beam_m: float,
    draft_m: float,
    mast_m: float,
    main_m2: float,
    jib_m2: float,
    *others: tuple[Headsail, float],
) -> Boat:
    """Guessed: hull spacing, freeboard and, but for the 46, mast height and sail split."""
    return Boat(
        kind=Kind.CATAMARAN,
        weight_kg=weight_kg,
        length_wl_m=length_m,
        beam_m=beam_m,
        hull_draft_m=0.7,
        draft_m=draft_m,
        board_area_m2=5.0,
        board_chord_m=2.5,
        rudder_area_m2=1.0,
        freeboard_m=2.8,
        mast_top_m=mast_m,
        boom_m=5.0,
        main_m2=main_m2,
        sail_sets=with_reefs(main_m2, jib_m2, *others),
        hull_spacing_m=0.74 * beam_m,
    )


LEOPARD_43 = CheckBoat(
    "Leopard 43",
    _leopard(14728, 12.49, 7.0, 1.57, 21.5, 78, 47.8),
    _grid(
        [6, 8, 10, 12, 14, 16, 20],
        {
            45: [3.46, 4.41, 5.21, 5.92, 6.60, 7.26, 8.20],
            60: [4.48, 5.56, 6.52, 7.39, 8.13, 8.79, 10.08],
            90: [4.87, 6.01, 7.05, 7.94, 8.73, 9.50, 11.28],
            120: [4.07, 5.11, 6.04, 6.92, 7.72, 8.43, 9.82],
            140: [3.29, 4.26, 5.13, 5.93, 6.69, 7.42, 8.71],
        },
    ),
    source=LEOPARD + "wp-content/uploads/2026/07/Leopard-43-Polars.pdf",
)
LEOPARD_46 = CheckBoat(
    "Leopard 46",
    _leopard(17656, 13.42, 7.35, 1.65, 22.9, 86.5, 54.0),
    _grid(
        [6, 8, 10, 12, 14, 16, 20],
        {
            45: [3.84, 4.78, 5.57, 6.30, 6.98, 7.60, 8.61],
            60: [4.77, 5.81, 6.75, 7.61, 8.34, 8.98, 10.20],
            90: [5.07, 6.17, 7.18, 8.05, 8.80, 9.51, 11.09],
            120: [4.30, 5.30, 6.20, 7.05, 7.82, 8.51, 9.79],
            140: [3.46, 4.42, 5.26, 6.04, 6.79, 7.50, 8.75],
        },
    ),
    source=LEOPARD
    + "news-and-events/blog/understanding-polar-diagrams-sailing-number-maximize-performance",
)
LEOPARD_52 = CheckBoat(
    "Leopard 52",
    _leopard(20517, 15.31, 8.16, 1.7, 25.0, 103.5, 64.8),
    _grid(
        [6, 8, 10, 12, 14, 16, 20],
        {
            45: [3.91, 4.92, 5.76, 6.52, 7.24, 7.91, 9.00],
            60: [4.84, 5.94, 6.92, 7.83, 8.61, 9.29, 10.56],
            90: [5.18, 6.32, 7.36, 8.30, 9.11, 9.85, 11.42],
            120: [4.32, 5.38, 6.30, 7.18, 8.00, 8.74, 10.07],
            140: [3.48, 4.46, 5.34, 6.15, 6.91, 7.66, 8.99],
        },
    ),
    source=LEOPARD_46.source,
)
RAPIDO_60 = CheckBoat(
    "Rapido 60",
    # Guessed: board and rudder, float length, freeboard, boom height. The spacing is 0.907 of
    # the beam, as on the Rapido 50.
    Boat(
        kind=Kind.TRIMARAN,
        weight_kg=10850,
        length_wl_m=17.7,
        beam_m=11.7,
        hull_draft_m=0.8,
        draft_m=3.48,
        board_area_m2=2.4,
        board_chord_m=0.9,
        rudder_area_m2=1.3,
        freeboard_m=1.67,
        mast_top_m=25.3,
        boom_m=3.5,
        main_m2=125,
        sail_sets=with_reefs(125, 71, (Headsail.REACHER, 130), (Headsail.SPINNAKER, 225)),
        mast_rotates=True,
        hull_spacing_m=10.6,
        float_length_m=17.0,
    ),
    _grid(
        [10, 14, 20],
        {
            45: [8.2, 10.4, 16.0],
            60: [10.0, 14.0, 20.7],
            75: [11.6, 16.4, 24.2],
            90: [12.4, 17.9, 26.5],
            110: [11.8, 16.6, 22.0],
            130: [10.4, 14.1, 22.3],
            150: [8.1, 11.0, 15.4],
            170: [6.4, 8.8, 12.1],
        },
    ),
    source="https://rapidotrimarans.com/harnessing-the-wind-with-rapido-trimarans-multihulls-world-australia-september-october-2021.html",
)
RAPIDO_50 = CheckBoat(
    "Rapido 50",
    # Guessed: board and rudder, float length, boom height.
    Boat(
        kind=Kind.TRIMARAN,
        weight_kg=8013,
        length_wl_m=15.2,
        beam_m=10.24,
        hull_draft_m=0.67,
        draft_m=3.52,
        board_area_m2=2.1,
        board_chord_m=0.8,
        rudder_area_m2=1.1,
        freeboard_m=1.67,
        mast_top_m=24.98,
        boom_m=3.4,
        main_m2=97,
        sail_sets=with_reefs(97, 57.5, (Headsail.REACHER, 150), (Headsail.SPINNAKER, 230)),
        mast_rotates=True,
        hull_spacing_m=9.29,
        float_length_m=14.6,
    ),
    _grid(
        [10, 14, 20],
        {
            45: [None, 10.7, 14.3],
            60: [9.1, 13.6, 19.4],
            75: [10.8, 17.1, 22.6],
            90: [11.5, 18.8, 22.5],
            110: [11.0, 17.6, 19.3],
            130: [9.7, 14.5, 20.4],
            150: [7.7, 10.6, 14.4],
            170: [6.2, 8.5, 11.5],
        },
    ),
    source=RAPIDO_60.source,
)
CHECK_BOATS = (
    J99,
    FIRST_36,
    FIRST_36_SE,
    LEOPARD_43,
    LEOPARD_46,
    LEOPARD_52,
    RAPIDO_60,
    RAPIDO_50,
)


def errors(check: CheckBoat) -> list[float]:
    """Model speed over published speed, minus one, for each point."""
    result = []
    for point in check.points:
        model = boat_speeds(check.boat, point.wind_kn, np.array([point.angle_deg])).knots[0]
        result.append(float(model / point.knots - 1))
    return result
