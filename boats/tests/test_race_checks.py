from dataclasses import replace

import pytest

from weather_router_boats.race_checks import (
    GUESSED_PERFORMANCE,
    BoatCheck,
    describe,
    for_the_site,
)
from weather_router_boats.races import Race, RaceCheck

RACES = [
    RaceCheck(Race("lake", year, "long", ((42.0, -87.0), (43.0, -87.0))), 1, 1.25)
    for year in range(2015, 2030)
]
PASSED = BoatCheck(
    "F-27",
    "full",
    RACES,
    slower_middle=1.25,
    error=0.099,
    change=0.049,
    unanswered=[],
)


def test_a_boat_that_passes_gets_a_grade_for_its_number_of_races() -> None:
    assert PASSED.grade == "A"
    assert replace(PASSED, races=RACES[:14]).grade == "B"
    assert replace(PASSED, races=RACES[:5]).grade == "B"


@pytest.mark.parametrize(
    "failed",
    [
        replace(PASSED, error=0.101),
        replace(PASSED, error=None),
        replace(PASSED, change=0.05),
        replace(PASSED, races=RACES[:4]),
        replace(PASSED, unanswered=["lake 2014 long: leg 1: took too long"]),
    ],
)
def test_a_boat_that_misses_one_part_of_the_bar_gets_no_grade(failed: BoatCheck) -> None:
    assert failed.grade is None


def test_the_site_sees_the_error_of_a_boat_without_a_grade() -> None:
    boat = for_the_site([replace(PASSED, error=0.138)], ["f-27"])["f-27"]
    assert (boat["grade"], boat["error"], len(boat["races"])) == (None, 0.138, 15)


def test_the_site_sees_how_many_races_had_no_answer() -> None:
    boats = for_the_site([replace(PASSED, unanswered=["one", "two"])], ["f-27", "f-28"])
    assert boats["f-27"]["races_without_answer"] == 2
    assert boats["f-28"]["races_without_answer"] == 0


def test_a_boat_without_any_answer_is_still_reported() -> None:
    lost = replace(PASSED, races=[], slower_middle=None, error=None, unanswered=["lake: too long"])
    assert "0 races, error not known, grade none" in describe(lost)
    assert "no route  lake: too long" in describe(lost)
    assert for_the_site([lost], ["f-27"])["f-27"]["races_without_answer"] == 1


def test_racers_sail_like_a_fast_quarter_and_others_like_the_middle_less_a_margin() -> None:
    fleet = replace(PASSED, boat_type="J/109", races=[replace(RACES[0], fast_quarter=0.8)])
    boat = for_the_site([PASSED, fleet], ["f-27"])["f-27"]
    assert boat["performance"] == {"race": 1.0, "passage": 0.7, "day_sail": 0.65}
    assert not boat["performance_is_guessed"]


def test_too_few_races_and_small_crews_do_not_set_the_speed() -> None:
    few = replace(PASSED, races=RACES[:4])
    solo = replace(PASSED, boat_type="J/109", crew="solo")
    boats = for_the_site([few, solo], ["f-27", "j-109", "f-28"])
    for boat in boats.values():
        assert boat["performance"] == GUESSED_PERFORMANCE
        assert boat["performance_is_guessed"]
    assert boats["j-109"]["races"] == []
