from dataclasses import replace

import pytest

from weather_router_boats.races import (
    Race,
    RaceCheck,
    Result,
    compare,
    errors_when_left_out,
)

LONG = Race("lake", 2020, "long", ((42.0, -87.0), (43.0, -87.0)))
SHORT = Race("lake", 2021, "short", ((42.0, -87.0), (42.5, -87.0)))


def result(race: Race, hours: float) -> Result:
    return Result(race, "F-27", "full", 0.0, hours)


def test_a_race_counts_once_through_its_middle_boat() -> None:
    results = [result(LONG, 10), result(LONG, 12), result(LONG, 20), result(SHORT, 6)]
    assert compare(results, [10, 10, 10, 5]) == [
        RaceCheck(LONG, 3, 1.2),
        RaceCheck(SHORT, 1, 1.2),
    ]


def test_only_a_fleet_shows_how_much_faster_good_crews_are() -> None:
    fleet = compare([result(LONG, hours) for hours in (9, 10, 11, 12, 13)], [10.0] * 5)
    assert fleet[0].fast_quarter == pytest.approx(9.5 / 11)
    assert compare([result(LONG, 9)] * 3, [10.0] * 3)[0].fast_quarter is None


def test_a_race_the_router_cannot_sail_is_left_out() -> None:
    assert compare([result(LONG, 10)], ["leg 1: took too long"]) == []


def test_each_race_is_predicted_from_other_events() -> None:
    second_day = replace(LONG, course_id="second day")
    checks = [RaceCheck(LONG, 1, 1.0), RaceCheck(second_day, 1, 1.1), RaceCheck(SHORT, 1, 1.32)]
    assert errors_when_left_out(checks) == pytest.approx(
        [1.32 - 1, 1.32 / 1.1 - 1, 1.05 / 1.32 - 1]
    )


def test_one_event_alone_predicts_nothing() -> None:
    assert errors_when_left_out([RaceCheck(LONG, 2, 1.2)]) == []
