"""The wind and the boat are made up so simply that the answers can be worked out by hand."""

import itertools
import json
import math
import os
import subprocess
from dataclasses import replace
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from weather_router_wind.wind_file import Crop, LatLonGrid, WindForecast, encode_wind_file

from weather_router_backtest import forecast_jobs, past_weather
from weather_router_backtest import run as run_module
from weather_router_backtest.past_weather import came_path
from weather_router_backtest.plan import Group, Mark, Plan, Region
from weather_router_backtest.run import (
    CAME_SHARES,
    HeldBackError,
    Run,
    ask,
    describe_answer,
    run_groups,
    sail_day,
)

DAY = date(2026, 1, 12)
KNOTS_PER_M_PER_S = 3600 / 1852
# Along the equator the shortest way runs due east, and a degree is 60 miles long.
START, FINISH = (0.0, -30.0), (0.0, -28.0)
DISTANCE_NM = 120.08
"""On a sphere with the radius that the engine uses."""
WIND_KN = 10.0
HOURS = DISTANCE_NM / WIND_KN
"""The made-up boat is as fast as the wind."""
HOUR_S = 3600
BOATS = run_module.BOATS
NASSAU_WIND = run_module.REPO / "tests/weather/miami-nassau"
NORTH_DEG, EAST_DEG = 0.0, 90.0
CLOSEST_TO_WIND_DEG = 30
"""The boat has no speed closer to the wind than this."""
# A small island with the open sea to the west of it.
REDONDA = Mark(place=(16.9383, -62.345), side="port")
WEST_OF_REDONDA = (16.9383, -62.7)


def program() -> Path:
    return Path(os.environ.get("WEATHER_ROUTER", run_module.PROGRAM))


def can_sail_passages() -> bool:
    if not program().exists():
        return False
    usage = subprocess.run([program()], capture_output=True, text=True, check=False).stderr
    return "sail-passages" in usage


needs_program = pytest.mark.skipif(
    not can_sail_passages(), reason="needs a release build that has sail-passages"
)


def region(models: tuple[str, ...]) -> Region:
    return Region(
        name="made-up",
        title="Made up",
        box=(-3.0, -33.0, 3.0, -25.0),
        start=START,
        marks=(),
        finish=FINISH,
        models=models,
        water=(),
        has_ensemble=True,
        has_coastal_current=False,
        has_fewer_passages=False,
        longest_hours=36,
    )


def plan(is_held_back: bool = False) -> Plan:
    group = Group(
        name=f"{DAY}", days=(DAY,), days_ahead=(0,), is_held_back=is_held_back, is_recent=True
    )
    return Plan(boats=("made-up",), regions=(region(("ECMWF",)),), groups=(group,))


@pytest.fixture(autouse=True)
def folders(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setattr(forecast_jobs, "WEATHER", tmp_path / "weather")
    monkeypatch.setattr(past_weather, "WEATHER", tmp_path / "weather")
    monkeypatch.setattr(run_module, "RESULTS", tmp_path / "results")
    monkeypatch.setattr(run_module, "BOATS", tmp_path)
    angles = list(range(30, 181, 10))
    speeds = [
        {"wind_kn": wind, "angles_deg": angles, "speeds_kn": [wind] * len(angles)}
        for wind in (5, 10, 20)
    ]
    boat = {"name": "Made up", "note": "", "tack_cost_s": 0, "gybe_cost_s": 0, "speeds": speeds}
    (tmp_path / "made-up-light.json").write_text(json.dumps(boat))
    return tmp_path


def save_wind(path: Path, speed_kn: float, from_deg: float = NORTH_DEG, hours: int = 72) -> None:
    """A steady wind on a coarse grid from the equator to the Caribbean."""
    first = int(datetime(2026, 1, 12, 12, tzinfo=UTC).timestamp())
    times = [first + hour * HOUR_S for hour in range(hours + 1)]
    crop = Crop(first_row=0, first_column=0, rows=9, columns=15)
    speed_m_per_s = np.full((len(times), crop.rows, crop.columns), speed_kn / KNOTS_PER_M_PER_S)
    from_rad = math.radians(from_deg)
    wind = WindForecast(
        model="ECMWF",
        source="made up",
        run_time_unix_s=first,
        model_last_time_unix_s=times[-1],
        valid_times_unix_s=times,
        wind_axes="true_north",
        grid=LatLonGrid(
            first_lat_deg=-3,
            lat_step_deg=3,
            first_lon_deg=-66,
            lon_step_deg=3,
            model_rows=crop.rows,
            model_columns=crop.columns,
            wraps=False,
        ),
        crop=crop,
        wind_u_m_per_s=-speed_m_per_s * math.sin(from_rad),
        wind_v_m_per_s=-speed_m_per_s * math.cos(from_rad),
        gust_m_per_s=np.full_like(speed_m_per_s, np.nan),
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(encode_wind_file(wind))


def save_weather(forecast_kn: float, came_kn: float, forecast_hours: int = 72) -> Plan:
    made_up = plan()
    [only_region], [group] = made_up.regions, made_up.groups
    path = forecast_jobs.forecast_path(only_region, DAY, "ECMWF")
    save_wind(path, forecast_kn, hours=forecast_hours)
    save_wind(came_path(only_region, group, "ECMWF"), came_kn)
    return made_up


def sail(made_up: Plan) -> dict[str, dict[str, Any]]:
    [only_region], [group] = made_up.regions, made_up.groups
    lines = sail_day(made_up, only_region, group, DAY, program())
    return {line["source"]: line for line in lines}


@needs_program
def test_a_perfect_forecast_has_no_error() -> None:
    lines = sail(save_weather(forecast_kn=WIND_KN, came_kn=WIND_KN))

    assert set(lines) == {"ECMWF", "Best", "Straight", "Perfect ECMWF"}
    for line in lines.values():
        assert line["planned_hours"] == pytest.approx(HOURS, rel=0.002)
    for source in ("ECMWF", "Best", "Straight"):
        assert set(lines[source]["strips"]) == {"10 percent", "3 percent"}
        for strip in lines[source]["strips"].values():
            assert strip["error"]["ECMWF"] == pytest.approx(0, abs=1e-6)


@needs_program
@pytest.mark.skipif(not NASSAU_WIND.exists(), reason="the stored forecasts are not in git")
def test_a_perfect_forecast_has_nearly_no_error_after_new_plans() -> None:
    """In this wind the boat falls behind its route from Miami to Nassau and plans again, twice."""
    wind = [str(NASSAU_WIND / f"{model}.wind") for model in ("hrrr", "ecmwf")]
    question = {
        "boat": str(BOATS / "corsair-36-light.json"),
        "start_unix_s": datetime(2026, 2, 5, 18, tzinfo=UTC).timestamp(),
        "start": (25.76, -80.1),
        "marks": [],
        "finish": (25.095, -77.35),
        "wind": wind,
        "waves": [],
        "current": [],
        "came": [wind],
        "came_shares": list(CAME_SHARES.values()),
        "band": None,
        "is_quick": False,
    }

    [answer] = ask(program(), [question])

    # The search takes slightly other steps inside the strip, so it is not exactly the same.
    for [came] in answer["came"]:
        assert came["hours"] == pytest.approx(answer["planned"]["hours"], rel=0.01)


@needs_program
def test_10_percent_less_wind_than_forecast_takes_a_ninth_longer() -> None:
    lines = sail(save_weather(forecast_kn=WIND_KN, came_kn=0.9 * WIND_KN))

    for source in ("Best", "Straight"):
        assert lines[source]["planned_hours"] == pytest.approx(HOURS, rel=0.002)
        for strip in lines[source]["strips"].values():
            assert strip["sailed_hours"]["ECMWF"] == pytest.approx(HOURS / 0.9, rel=0.002)
            assert strip["error"]["ECMWF"] == pytest.approx(0.9 - 1, abs=0.002)
    assert lines["Perfect ECMWF"]["planned_hours"] == pytest.approx(HOURS / 0.9, rel=0.002)


@needs_program
def test_turned_wind_costs_no_time_at_a_mark_close_to_land() -> None:
    """The boat beats to the island, goes around it and comes back before the wind."""
    made_up = save_weather(forecast_kn=WIND_KN, came_kn=WIND_KN)
    [sea], [group] = made_up.regions, made_up.groups
    loop = replace(sea, start=WEST_OF_REDONDA, marks=(REDONDA,), finish=WEST_OF_REDONDA)
    save_wind(forecast_jobs.forecast_path(loop, DAY, "ECMWF"), WIND_KN, EAST_DEG)
    save_wind(came_path(loop, group, "ECMWF"), WIND_KN, EAST_DEG + 10)

    lines = sail(replace(made_up, regions=(loop,)))

    way_nm = 60 * (REDONDA.place[1] - WEST_OF_REDONDA[1]) * math.cos(math.radians(REDONDA.place[0]))
    # On both tacks together the boat gets to windward as fast as at 30 degrees to the wind.
    beat_nm = way_nm / math.cos(math.radians(CLOSEST_TO_WIND_DEG))
    turned_beat_nm = beat_nm * math.cos(math.radians(10))
    best_hours = lines["Perfect ECMWF"]["planned_hours"]
    # The way around the island is a bit longer than to its middle and back.
    assert best_hours == pytest.approx((turned_beat_nm + way_nm) / WIND_KN, rel=0.05)
    for source in ("Best", "Straight"):
        line = lines[source]
        assert line["planned_hours"] == pytest.approx((beat_nm + way_nm) / WIND_KN, rel=0.05)
        for strip in line["strips"].values():
            assert strip["sailed_hours"]["ECMWF"] == pytest.approx(best_hours, rel=0.01)
            assert strip["faults"] == {}


@needs_program
def test_the_8_in_10_time_is_that_of_the_41st_of_51_members(folders: Path) -> None:
    made_up = save_weather(forecast_kn=WIND_KN, came_kn=WIND_KN)
    members = folders / "weather/made-up" / f"{DAY}" / "ECMWF ensemble"
    # From 15 down to 10 knots, so the 41st fastest has 11 knots.
    for number in range(51):
        save_wind(members / f"{number:02}.wind", 15 - number / 10)

    line = sail(made_up)["8 in 10"]

    assert line["planned_hours"] == pytest.approx(DISTANCE_NM / 11, rel=0.005)
    for strip in line["strips"].values():
        assert strip["error"]["ECMWF"] == pytest.approx(10 / 11 - 1, abs=0.005)


@needs_program
def test_a_forecast_that_ends_too_soon_gives_a_reason_and_no_time() -> None:
    lines = sail(save_weather(forecast_kn=WIND_KN, came_kn=WIND_KN, forecast_hours=14))

    assert lines["Best"]["problem"]
    assert "planned_hours" not in lines["Best"]
    assert lines["Perfect ECMWF"]["planned_hours"] == pytest.approx(HOURS, rel=0.002)


def test_a_passage_that_no_crew_would_sail_is_counted_apart() -> None:
    run = Run(0, "made-up", "Best", ("HRRR", "ECMWF"), {})
    good = {"hours": 20.0, "touches_land": False, "wrong_side": [], "without_sails_kn": None}
    planned = good | {"hours": 22.0}
    gale = good | {"hours": 25.0, "without_sails_kn": 36.5}
    ashore = good | {"touches_land": True, "wrong_side": [0]}

    line = describe_answer(run, {"planned": planned, "came": [[good, gale], [good, good]]})
    no_plan = describe_answer(run, {"planned": ashore, "came": [[good, good], [good, good]]})

    wide, narrow = line["strips"]["10 percent"], line["strips"]["3 percent"]
    assert wide["sailed_hours"] == {"HRRR": 20.0, "ECMWF": 25.0}
    assert wide["error"] == {"HRRR": pytest.approx(0.1)}
    assert wide["faults"] == {"ECMWF": {"without_sails_kn": 36.5}}
    assert narrow["error"] == {"HRRR": pytest.approx(0.1), "ECMWF": pytest.approx(0.1)}
    assert no_plan["planned_faults"] == {"touches_land": True, "wrong_side": [0]}
    assert all(strip["error"] == {} for strip in no_plan["strips"].values())


@needs_program
def test_best_goes_on_without_a_model_that_the_site_leaves_out() -> None:
    made_up = save_weather(forecast_kn=WIND_KN, came_kn=WIND_KN)
    [sea] = made_up.regions
    with_rrfs = replace(sea, models=("RRFS", "ECMWF"))
    note = forecast_jobs.left_out_note(forecast_jobs.forecast_path(sea, DAY, "RRFS"))
    note.write_text("The newest RRFS run is 103 hours old.\n")

    lines = sail(replace(made_up, regions=(with_rrfs,)))

    assert lines["Best"]["planned_hours"] == pytest.approx(HOURS, rel=0.002)
    assert lines["Best"]["left_out"] == ["RRFS"]
    assert lines["RRFS"]["problem"] == "The newest RRFS run is 103 hours old."


@needs_program
def test_a_missing_file_is_a_problem_of_its_own_line_only() -> None:
    made_up = save_weather(forecast_kn=WIND_KN, came_kn=WIND_KN)
    forecast_jobs.forecast_path(made_up.regions[0], DAY, "ECMWF").unlink()

    lines = sail(made_up)

    assert "There is no file" in lines["Best"]["problem"]
    assert "problem" not in lines["Perfect ECMWF"]


@needs_program
def test_every_line_says_whether_its_day_was_held_back(folders: Path) -> None:
    save_weather(forecast_kn=WIND_KN, came_kn=WIND_KN)

    run_groups(plan(is_held_back=True), [f"{DAY}"], may_use_held_back=True, program=program())

    lines = (folders / f"results/made-up/{DAY}.jsonl").read_text().splitlines()
    assert len(lines) == 4
    assert all(json.loads(line)["is_held_back"] for line in lines)


def test_a_held_back_day_is_refused_without_the_flag(folders: Path) -> None:
    with pytest.raises(HeldBackError, match="held back"):
        run_groups(plan(is_held_back=True), [f"{DAY}"], may_use_held_back=False, program=program())
    # Without names the held back days are left out in silence.
    run_groups(plan(is_held_back=True), [], may_use_held_back=False, program=program())
    assert not (folders / "results").exists()


def test_regions_are_finished_one_after_the_other(
    folders: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lake, loop = (replace(region(("ECMWF",)), name=name) for name in ("lake", "loop"))
    [week] = plan().groups
    friday = replace(week, name="2026-01-16", days=(date(2026, 1, 15), date(2026, 1, 16)))
    regions = (lake, replace(loop, has_fewer_passages=True))
    done = []

    for place, group in itertools.product(regions, (week, friday)):
        save_wind(came_path(place, group, "ECMWF"), WIND_KN)

    def note_day(_: Plan, place: Region, group: Group, day: date, *rest: object) -> None:
        done.append((place.name, day.day, len(os.sched_getaffinity(0))))

    monkeypatch.setattr(run_module, "_save_day", note_day)
    cores = len(os.sched_getaffinity(0))
    everything = replace(plan(), regions=regions, groups=(week, friday))
    run_groups(everything, [], may_use_held_back=False, program=program())

    # The loop leaves out Thursday the 15th.
    lake_days = [("lake", day, cores) for day in (12, 15, 16)]
    assert done == [*lake_days, ("loop", 12, cores), ("loop", 16, cores)]
    with pytest.raises(ValueError, match="processes"):
        run_groups(everything, [], False, program(), processes=cores + 1)


def test_a_group_that_is_not_in_the_plan_is_refused() -> None:
    with pytest.raises(ValueError, match="no group 2020-01-01"):
        run_groups(plan(), ["2020-01-01"], may_use_held_back=False, program=program())


def test_the_correction_changes_the_plans_and_not_the_wind_that_came(folders: Path) -> None:
    lake = region(("HRRR", "ECMWF"))
    [group] = plan().groups
    raw = forecast_jobs.forecast_path(lake, DAY, "HRRR")
    raw.parent.mkdir(parents=True)
    raw.touch()

    runs = run_module._runs(plan(), lake, group, DAY, is_corrected=True)

    corrected, ecmwf = (str(raw.with_name(f"{name}.wind")) for name in ("HRRR corrected", "ECMWF"))
    winds = {run.source: run.question["wind"] for run in runs}
    assert winds["HRRR"] == [corrected]
    assert winds["ECMWF"] == [ecmwf]
    assert winds["Best"] == winds["Straight"] == [corrected, ecmwf]
    came = [str(came_path(lake, group, model)) for model in ("HRRR", "ECMWF")]
    assert winds["Perfect HRRR"] == came
    assert runs[0].question["came"] == [came, came[1:]]


def test_a_week_waits_for_the_wind_that_came(
    folders: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    run_groups(plan(), [], may_use_held_back=False, program=Path("no-program"))

    assert not (folders / "results").exists()
    assert f"Left out made-up, {DAY}: the wind that came of ECMWF is missing." in (
        capsys.readouterr().out
    )
