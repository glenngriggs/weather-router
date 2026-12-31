"""Made up answers of the Overpass server."""

import json
from pathlib import Path
from typing import Any

import pytest
import shapely
from shapely.geometry.base import BaseGeometry

from weather_router_map import obstacles
from weather_router_map.areas import DETAILED_AREAS
from weather_router_map.cells import Cell
from weather_router_map.downloads import DownloadError, Source
from weather_router_map.land_file import UNITS_PER_DEG
from weather_router_map.obstacles import fetch_obstacles, obstacle_shapes, read_obstacles
from weather_router_map.sea import land_in_cell
from weather_router_map.shore import shore_of_cell

CELL = Cell(41, -82)


def way(number: int, *points: tuple[float, float], **tags: str) -> dict[str, Any]:
    geometry = [{"lon": lon, "lat": lat} for lon, lat in points]
    return {"type": "way", "id": number, "tags": tags, "geometry": geometry}


def point(lon_deg: float, lat_deg: float, **tags: str) -> dict[str, Any]:
    return {"type": "node", "id": 1, "lon": lon_deg, "lat": lat_deg, "tags": tags}


def is_blocked(obstacles: list[BaseGeometry], *points: tuple[float, float]) -> bool:
    """Whether a boat would cross the coast that comes out in the end."""
    shore = shore_of_cell(CELL, land_in_cell(CELL, [CELL.square], obstacles))
    route = shapely.LineString([(lon * UNITS_PER_DEG, lat * UNITS_PER_DEG) for lon, lat in points])
    return any(route.intersects(shapely.LineString(line)) for line in shore.lines)


def test_breakwaters_stop_the_boat_and_the_entrance_stays_open() -> None:
    # Two arms with 40 meters between their heads.
    west = way(1, (-81.7, 41.5), (-81.6502, 41.5), man_made="breakwater")
    east = way(2, (-81.6497, 41.5), (-81.6, 41.5), man_made="breakwater")
    arms = [shape for arm in (west, east) for shape in obstacle_shapes(arm)]
    assert is_blocked(arms, (-81.68, 41.49), (-81.68, 41.51))
    assert is_blocked(arms, (-81.62, 41.49), (-81.62, 41.51))
    assert not is_blocked(arms, (-81.64995, 41.49), (-81.64995, 41.51))


def test_a_lighthouse_in_open_water_is_a_small_square() -> None:
    [square] = obstacle_shapes(point(-81.5, 41.5, man_made="lighthouse"))
    assert is_blocked([square], (-81.51, 41.5), (-81.49, 41.5))
    assert 3_500 < square.area < 4_700
    assert not is_blocked([square], (-81.51, 41.5005), (-81.49, 41.5005))


def test_a_pier_drawn_as_an_area_is_closed_all_over() -> None:
    corners = [(-81.5, 41.5), (-81.49, 41.5), (-81.49, 41.501), (-81.5, 41.501), (-81.5, 41.5)]
    [pier] = obstacle_shapes(way(1, *corners, man_made="pier"))
    assert pier.contains(shapely.Point(-81.495 * UNITS_PER_DEG, 41.5005 * UNITS_PER_DEG))


def test_a_rock_gets_more_room_than_a_wall() -> None:
    corners = [(-81.5, 41.5), (-81.4999, 41.5), (-81.4999, 41.5001), (-81.5, 41.5)]
    [rock] = obstacle_shapes(way(1, *corners, natural="bare_rock"))
    [pier] = obstacle_shapes(way(1, *corners, man_made="pier"))
    assert rock.bounds[3] - pier.bounds[3] > 10


def test_an_islet_made_of_two_lines_is_filled() -> None:
    halves = (
        [(-81.5, 41.5), (-81.49, 41.5), (-81.49, 41.51)],
        [(-81.49, 41.51), (-81.5, 41.51), (-81.5, 41.5)],
    )
    islet = {
        "type": "relation",
        "id": 1,
        "tags": {"place": "islet"},
        "members": [{**way(n, *half), "role": "outer"} for n, half in enumerate(halves)],
    }
    whole = shapely.union_all(obstacle_shapes(islet))
    assert whole.contains(shapely.Point(-81.495 * UNITS_PER_DEG, 41.505 * UNITS_PER_DEG))


def test_what_two_answers_both_have_counts_once(tmp_path: Path) -> None:
    answer = {"elements": [way(1, (-81.7, 41.5), (-81.6, 41.5), man_made="groyne")]}
    files = [tmp_path / name for name in ("one.json", "two.json")]
    for file in files:
        file.write_text(json.dumps(answer))
    assert len(list(read_obstacles(files))) == 1


@pytest.mark.parametrize(
    "tags",
    [
        {"power": "generator", "generator:source": "wind", "seamark:type": "landmark"},
        {"seamark:type": "platform"},
        {"seamark:type": "rock"},
        {"seamark:type": "rock", "seamark:rock:water_level": "covers"},
    ],
)
def test_turbines_and_rocks_that_come_out_of_the_water_are_land(tags: dict[str, str]) -> None:
    [square] = obstacle_shapes(point(-81.5, 41.5, **tags))
    assert 3_500 < square.area < 4_700


@pytest.mark.parametrize("kind", ["way", "node"])
def test_a_rock_that_is_always_under_water_is_not_land(kind: str) -> None:
    tags = {"natural": "rock", "seamark:type": "rock", "seamark:rock:water_level": "submerged"}
    ring = [(-81.5, 41.5), (-81.4999, 41.5), (-81.4999, 41.5001), (-81.5, 41.5)]
    rock = point(-81.5, 41.5, **tags) if kind == "node" else way(1, *ring, **tags)
    assert obstacle_shapes(rock) == []


def test_a_light_on_a_pole_is_closed_but_leaves_the_channel_beside_it_open() -> None:
    light = obstacle_shapes(point(-81.5, 41.5, **{"seamark:type": "beacon_special_purpose"}))
    assert is_blocked(light, (-81.51, 41.5), (-81.49, 41.5))
    # Its place can be a little off. This is 13 meters away, and then 28.
    assert is_blocked(light, (-81.51, 41.50012), (-81.49, 41.50012))
    assert not is_blocked(light, (-81.51, 41.50025), (-81.49, 41.50025))


def test_the_questions_ask_for_all_that_stands_in_the_water() -> None:
    asked = " ".join(obstacles.QUESTIONS.values())
    for kind in (
        "breakwater",
        "groyne",
        "pier",
        "lighthouse",
        "islet",
        "bare_rock",
        "offshore_platform",
        '["generator:source"=wind]',
        "rock|platform",
        "landmark",
        "light_major",
        "light_minor",
        "special_purpose",
        "tower",
    ):
        assert kind in asked, kind


def test_the_boxes_cover_every_detailed_cell() -> None:
    boxes = [shapely.box(*box.degrees) for box in obstacles._boxes()]
    cells = {cell for area in DETAILED_AREAS.values() for cell in area.cells()}
    asked = shapely.union_all(boxes)
    shapely.prepare(asked)
    squares = [
        shapely.box(cell.west_deg, cell.south_deg, cell.west_deg + 1, cell.south_deg + 1)
        for cell in cells
    ]
    assert bool(shapely.covers(asked, squares).all())


def answers(monkeypatch: pytest.MonkeyPatch, text: str) -> None:
    """Every question gets this answer, and it goes into the cache."""

    def fetch(source: Source, cache_folder: Path) -> Path:
        file = cache_folder / source.name / "answer.json"
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text)
        return file

    monkeypatch.setattr(obstacles, "fetch", fetch)
    monkeypatch.setattr(obstacles, "PAUSE_S", 0)


@pytest.mark.parametrize(
    "text",
    [
        '{"elements": [], "remark": "runtime error: Query timed out"}',
        "<html>The server is too busy</html>",
        '{"elements": [{"type": "node"',
        '{"version": 0.6}',
        "[]",
    ],
)
def test_a_bad_answer_stops_the_build_and_leaves_the_cache(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, text: str
) -> None:
    answers(monkeypatch, text)
    with pytest.raises(DownloadError):
        fetch_obstacles(tmp_path)
    assert not list(tmp_path.rglob("answer.json"))


def test_an_empty_answer_is_fine(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    answers(monkeypatch, '{"elements": []}')
    sources, files = fetch_obstacles(tmp_path)
    assert len(files) == len(sources) == len(obstacles.QUESTIONS) * len(obstacles._boxes())
    assert len({source.name for source in sources}) == len(sources)
