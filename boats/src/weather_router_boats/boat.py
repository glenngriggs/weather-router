"""What the speed model needs to know about a boat."""

from dataclasses import dataclass, field
from enum import StrEnum

WATER_DENSITY = 1025.0
AIR_DENSITY = 1.225
GRAVITY = 9.81
KNOT = 1852 / 3600


class Kind(StrEnum):
    TRIMARAN = "trimaran"
    CATAMARAN = "catamaran"
    MONOHULL = "monohull"


class Headsail(StrEnum):
    NONE = "none"
    JIB = "jib"
    REACHER = "reacher"
    """A screacher or code zero: large, but flat enough to reach with."""
    SPINNAKER = "spinnaker"


@dataclass(frozen=True)
class SailSet:
    """Sails that are up together, and the strongest true wind they are meant for."""

    name: str
    main_m2: float
    headsail: Headsail
    headsail_m2: float
    max_wind_kn: float


@dataclass(frozen=True)
class Boat:
    kind: Kind
    weight_kg: float
    """With crew and gear."""
    length_wl_m: float
    beam_m: float
    hull_draft_m: float
    draft_m: float
    """With the board down."""
    board_area_m2: float
    board_chord_m: float
    rudder_area_m2: float
    freeboard_m: float
    mast_top_m: float
    """Above the water."""
    boom_m: float
    """Above the water."""
    main_m2: float
    sail_sets: tuple[SailSet, ...]
    mast_rotates: bool = False
    hull_spacing_m: float = 0.0
    """Between the middles of the two floats, or of the two hulls."""
    float_length_m: float = 0.0
    hull_beam_wl_m: float = 0.0
    """Only monohulls need it."""
    ballast_kg: float = 0.0
    crew_kg: float = 0.0
    limits: "Limits" = field(default_factory=lambda: Limits())


@dataclass(frozen=True)
class Limits:
    """How hard the boat is sailed. This decides when it reefs."""

    lifted_share: float = 0.7
    """Share of the wind force that would lift the main hull or the windward hull."""
    heel_deg: float = 25.0
    """For monohulls."""
    bow_down_share: float = 0.1
    """Largest bow down moment, as a share of weight times length."""
