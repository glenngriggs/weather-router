"""Reads the spec files in boats/specs and turns them into boats the model can sail."""

import json
from dataclasses import dataclass
from enum import StrEnum
from pathlib import Path
from typing import Any

from weather_router_boats.boat import Boat, Headsail, Kind, SailSet

SPECS = Path(__file__).parents[2] / "specs"


class Weight(StrEnum):
    LOW = "low"
    LIGHT = "light"
    LOADED = "loaded"
    HIGH = "high"


class Board(StrEnum):
    LOW = "low"
    MIDDLE = "middle"
    HIGH = "high"


@dataclass(frozen=True)
class SpecFile:
    id: str
    name: str
    version: str
    content: dict[str, Any]

    def boat(self, weight: Weight = Weight.LIGHT, board: Board = Board.MIDDLE) -> Boat:
        specs = {key: spec["chosen"] for key, spec in self.content["specs"].items()}
        light = self.content["weight_kg"]["light"]
        weight_kg = {
            Weight.LOW: light["low"],
            Weight.LIGHT: light["middle"],
            Weight.LOADED: self.content["weight_kg"]["loaded"],
            Weight.HIGH: light["high"],
        }[weight]
        kind = Kind(self.content["kind"])
        if kind is Kind.MONOHULL:
            only_this_kind = {
                "hull_beam_wl_m": self.content["guessed"]["hull_beam_wl_m"]["middle"],
                "ballast_kg": specs["ballast_kg"],
                "crew_kg": specs["crew_racing_kg"],
            }
        else:
            only_this_kind = {
                "hull_spacing_m": specs["float_centerline_spacing_m"],
                "float_length_m": specs["float_length_m"],
            }
        return Boat(
            kind=kind,
            weight_kg=weight_kg,
            length_wl_m=specs["lwl_m"],
            beam_m=specs["beam_overall_m"],
            hull_draft_m=specs["main_hull_draft_m"],
            draft_m=specs["draft_board_down_m"],
            board_area_m2=self.content["board_m2"][board.value],
            board_chord_m=specs["board_chord_m"],
            rudder_area_m2=specs["rudder_area_m2"],
            # The mast stands on the cabin, so this is a little more than the side of the hull.
            freeboard_m=specs["mast_height_above_water_m"] - specs["mast_height_above_deck_m"],
            mast_top_m=specs["mast_height_above_water_m"],
            boom_m=specs["boom_height_m"],
            main_m2=specs["mainsail_area_m2"],
            sail_sets=tuple(
                SailSet(
                    sails["name"],
                    sails["main_m2"],
                    Headsail(sails["headsail"]),
                    sails["headsail_m2"],
                    # Manuals write their limits for cruising, which is the loaded boat.
                    sails["max_wind_kn"]
                    if weight is Weight.LOADED
                    else sails.get("racing_max_wind_kn", sails["max_wind_kn"]),
                )
                for sails in self.content["sail_sets"]
            ),
            mast_rotates=bool(specs["mast_rotates"]),
            **only_this_kind,
        )


def read_specs(boat_id: str) -> SpecFile:
    content = json.loads((SPECS / f"{boat_id}.json").read_text())
    return SpecFile(boat_id, content["name"], content["version"], content)


def all_boat_ids() -> list[str]:
    return sorted(path.stem for path in SPECS.glob("*.json"))
