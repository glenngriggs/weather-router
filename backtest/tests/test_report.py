"""The results are made up so simply that the numbers can be worked out by hand."""

import json
from dataclasses import replace
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import pytest

from weather_router_backtest import run as run_module
from weather_router_backtest.plan import Plan, read_plan
from weather_router_backtest.report import compare_with_best, report
from weather_router_backtest.run import CAME_SHARES

LAKE, NEW_ENGLAND = read_plan().regions[:2]
TRUTHS = ("HRRR", "ECMWF")
MONDAY = date(2026, 9, 28)


@pytest.fixture(autouse=True)
def results(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setattr(run_module, "RESULTS", tmp_path)
    return tmp_path


def line(source: str, planned: float, sailed: float, week: int = 0) -> dict[str, Any]:
    """The boat sails the same time in both strips and in both kinds of wind that came."""
    monday = MONDAY + timedelta(weeks=week)
    truths = () if source.startswith("Perfect") else TRUTHS
    strip = {
        "sailed_hours": dict.fromkeys(truths, sailed),
        "error": dict.fromkeys(truths, planned / sailed - 1),
        "not_arrived": {},
        "faults": {},
    }
    return {
        "group": f"{monday}",
        "is_recent": True,
        "is_held_back": False,
        "day": f"{monday}",
        "left_out": [],
        "days_ahead": 0,
        "boat": "f-27",
        "source": source,
        "planned_hours": planned,
        "planned_faults": {},
        "strips": {name: json.loads(json.dumps(strip)) for name in CAME_SHARES},
    }


def passage(week: int = 0, best: float = 40, ecmwf: float = 50) -> list[dict[str, Any]]:
    """Best and ECMWF plan these hours and arrive after 40. A perfect route takes 39 hours."""
    return [
        line("Best", best, 40, week),
        line("ECMWF", ecmwf, 40, week),
        line("Straight", 42, 42, week),
        line("Perfect HRRR", 39, 39, week),
        line("Perfect ECMWF", 39, 39, week),
    ]


def report_on(folder: Path, lines: list[dict[str, Any]], is_held_back: bool = False) -> str:
    (folder / LAKE.name).mkdir()
    (folder / LAKE.name / "day.jsonl").write_text("".join(f"{json.dumps(one)}\n" for one in lines))
    regions = (replace(LAKE, models=("HRRR", "ECMWF")), NEW_ENGLAND)
    return report(Plan(boats=("f-27",), regions=regions, groups=()), is_held_back)


def rows(text: str, source: str) -> list[list[str]]:
    """The cells after the source in the tables for 0 days ahead."""
    start = f"| 0 | {source} | "
    return [row.split(" | ")[2:] for row in text.splitlines() if row.startswith(start)]


def apart(text: str) -> list[str]:
    """The rows of the last table, without its two header lines."""
    return text.partition("Counted apart\n\n")[2].partition("\n\n")[0].splitlines()[2:]


def test_the_numbers_are_those_of_the_plan(results: Path) -> None:
    text = report_on(results, passage(best=38) + passage(week=1, best=43.2))

    main, sizes = rows(text, "Best")[0], rows(text, "Best")[2]
    # Errors of -5 and +8 percent, an hour behind a perfect route and two before the straight way.
    assert main == ["HRRR", "2", "+1.5%", "+1.5%", "+60", "+60", "+120 / +120 |"]
    assert sizes == ["HRRR", "6.5%", "6.5%", "156", "156", "100%", "100% |"]
    assert rows(text, "ECMWF")[0][2] == "+25.0%"
    assert rows(text, "Best minus ECMWF")[2][1:3] == ["-18.5%", "-18.5%"]
    assert "15 percent too light" in text


def test_a_region_without_results_says_so(results: Path) -> None:
    text = report_on(results, passage())

    assert f"### {NEW_ENGLAND.title}\n\nNo results yet." in text


def test_best_is_not_compared_with_itself(results: Path) -> None:
    """On the ocean it is made of one model only."""
    (results / LAKE.name).mkdir()
    lines = "".join(f"{json.dumps(one)}\n" for one in passage())
    (results / LAKE.name / "day.jsonl").write_text(lines)

    text = report(Plan(("f-27",), (replace(LAKE, models=("ECMWF",)),), ()), is_held_back=False)

    assert "Best is ECMWF alone here" in text
    assert "##### Best, where it has an answer" in text
    assert "Best and ECMWF" not in text
    assert not rows(text, "Best minus ECMWF")


def test_a_passage_without_an_answer_is_left_out_for_both_and_counted(results: Path) -> None:
    first, second = passage(), passage(week=1, best=80)
    about = {name: second[1][name] for name in list(second[1])[:8]}
    second[1] = about | {"problem": "There is no file /home/somebody/ECMWF waves.wind."}

    text = report_on(results, first + second)

    assert rows(text, "Best")[0][1:3] == ["1", "+0.0%"]
    assert apart(text) == ["| 0 | ECMWF | no answer: There is no file ECMWF waves.wind. | 1 of 2 |"]


def test_faults_and_boats_that_did_not_arrive_are_counted_apart(results: Path) -> None:
    ashore, late, good = passage(best=80), passage(week=1, best=80), passage(week=2)
    for strip, outcome in ((ashore[0], "faults"), (late[0], "not_arrived")):
        narrow = strip["strips"]["3 percent"]
        del narrow["error"]["HRRR"]
        narrow[outcome]["HRRR"] = {"touches_land": True} if outcome == "faults" else "too late"
    del late[0]["strips"]["3 percent"]["sailed_hours"]["HRRR"]

    text = report_on(results, ashore + late + good)

    assert rows(text, "Best")[0][1:3] == ["1", "+0.0%"]
    assert apart(text) == [
        "| 0 | Best | did not arrive, strict crew (3 %), HRRR | 1 of 3 |",
        "| 0 | Best | the boat touches land, strict crew (3 %), HRRR | 1 of 3 |",
    ]


def test_the_range_comes_from_whole_weeks(results: Path) -> None:
    """20 passages in one week are no more certain than one."""
    same_week = [passage(best=44) for _ in range(20)]
    for number, lines in enumerate(same_week):
        for one in lines:
            one["boat"] = f"boat {number}"
    few_weeks = passage(week=1) + passage(week=2)

    text = report_on(results, [one for lines in same_week for one in lines] + few_weeks)

    # Some draws never have the first week. At most two of three are that week in 95 of 100 draws.
    assert rows(text, "Best")[2][1] == "9.1% (0.0% to 9.8%)"


def test_a_boat_that_did_not_arrive_is_too_late_for_the_8_in_10_time(results: Path) -> None:
    in_time, late, missing = (line("8 in 10", 41, hours, week=0) for hours in (40, 42, 40))
    del missing["strips"]["3 percent"]["sailed_hours"]["HRRR"]
    lines = passage()
    for number, safe in enumerate((in_time, late, missing)):
        lines.append(safe | {"boat": f"boat {number}"})

    text = report_on(results, lines)

    assert "| all | HRRR | 2 of 3, 67% | 1 of 3, 33% |" in text


def test_held_back_days_never_mix_with_the_others(results: Path) -> None:
    held_back = [one | {"is_held_back": True} for one in passage(week=2, best=80)]
    lines = passage() + held_back

    assert "+100.0%" not in report_on(results, lines)
    with_flag = report(Plan(("f-27",), (LAKE,), ()), is_held_back=True)
    assert "+100.0%" in with_flag
    assert "+0.0%" not in with_flag


def test_the_question_takes_all_departures_together_from_the_corrected_plans(results: Path) -> None:
    # Errors of 20 and then 0 percent for Best, and of 10 and 10 percent for ECMWF.
    later = [one | {"days_ahead": 2} for one in passage(best=40, ecmwf=44)]
    lines = passage(best=48, ecmwf=44) + later + passage(week=1, best=80, ecmwf=40)
    for one in lines[-5:]:
        one["is_held_back"] = True
    (results / "corrected" / LAKE.name).mkdir(parents=True)
    file = results / "corrected" / LAKE.name / "day.jsonl"
    file.write_text("".join(f"{json.dumps(one)}\n" for one in lines))

    arrival = compare_with_best(LAKE, "ECMWF", is_held_back=False)

    assert arrival.passages == 2
    assert arrival.days == {f"{MONDAY}"}
    assert len(arrival.points) == 4
    assert list(arrival.points.values()) == pytest.approx([0.0] * 4)
    held_back = compare_with_best(LAKE, "ECMWF", is_held_back=True)
    assert list(held_back.points.values()) == pytest.approx([100.0] * 4)
    assert report(Plan(("f-27",), (LAKE,), ()), is_held_back=False).endswith("No results yet.\n")
