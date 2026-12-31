"""Tests a finished coastline on real places."""

from pathlib import Path

from weather_router_map.coast import Coast, Place
from weather_router_map.known_places import HARBORS, LAND, WALLS, WATER, WAYS_OVER_WATER

HARBOR_MARGIN_DEG = 0.03


def check_coast(land_folder: Path) -> list[str]:
    """Print every result and return the failures."""
    coast = Coast(land_folder)
    failures: list[str] = []

    def report(is_right: bool, text: str) -> None:
        print(f"{'ok  ' if is_right else 'FAIL'} {text}", flush=True)
        if not is_right:
            failures.append(text)

    for place in WATER:
        report(not coast.is_land(place), f"water: {place.name}")
    for place in LAND:
        report(coast.is_land(place), f"land: {place.name}")
    places = {place.name: place for place in WATER}
    for start, finish, margin_deg in WAYS_OVER_WATER:
        clearance = coast.widest_way(places[start], places[finish], margin_deg)
        report(clearance is not None, f"way with {clearance} m on both sides: {start} to {finish}")
    for name, start_deg, finish_deg in WALLS:
        is_crossed = coast.is_crossed(Place(name, *start_deg), Place(name, *finish_deg))
        report(is_crossed, f"breakwater: {name}")
    for name, inside_deg, outside_deg in HARBORS:
        inside, outside = Place(name, *inside_deg), Place(name, *outside_deg)
        is_afloat = not coast.is_land(inside) and not coast.is_land(outside)
        clearance = coast.widest_way(inside, outside, HARBOR_MARGIN_DEG) if is_afloat else None
        report(clearance is not None, f"harbor open with {clearance} m on both sides: {name}")
    return failures
