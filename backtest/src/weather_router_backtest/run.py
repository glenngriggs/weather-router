"""Plans the passages of a day on its forecasts and sails them through the wind that came."""

import json
import math
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

from weather_router_backtest.forecast_jobs import (
    coastal_current_folder,
    ensemble_folder,
    forecast_path,
    left_out_note,
)
from weather_router_backtest.past_weather import came_models, came_path, regions_of
from weather_router_backtest.plan import (
    FOLDER,
    Group,
    Plan,
    Region,
    departure,
    groups_named,
    sailed_days,
    sailed_days_ahead,
)

REPO = FOLDER.parent
BOATS = REPO / "boats/data"
PROGRAM = REPO / "target/release/weather-router"
RESULTS = FOLDER / "results"
CORRECT_HRRR = FOLDER / "correctHrrr.ts"
BEST = "Best"
STRAIGHT = "Straight"
EIGHT_IN_TEN = "8 in 10"
SAFE_SHARE = 0.8
# The widest strip in which the site sails one choice through all members of the ensemble.
CHOICE_BAND_SHARE = 0.1
# In the wind that came the boat keeps to a strip around its plan. The wide one is for a crew that
# adapts well, the narrow one for a crew that follows the plan strictly. See docs/BACKTEST.md.
CAME_SHARES = {"10 percent": CHOICE_BAND_SHARE, "3 percent": 0.03}
HOUR_S = 3600

Question = dict[str, Any]
"""One line of input for `weather-router sail-passages`."""
Answer = dict[str, Any]


class HeldBackError(Exception):
    """Nobody may look at these days before the end."""


@dataclass(frozen=True)
class Run:
    days_ahead: int
    boat: str
    source: str
    """The forecast that the route is made with: a model, Best, or the wind that came itself."""
    truths: tuple[str, ...]
    """The model behind each kind of wind that the boat then sails in."""
    question: Question


def run_groups(
    plan: Plan,
    names: list[str],
    may_use_held_back: bool,
    program: Path,
    processes: int = 1,
    is_corrected: bool = False,
) -> None:
    """Without names it takes all groups that are not held back, or with the flag only those.

    With the correction it only takes recent weeks, because the site never had the older days.
    It finishes one region after the other, in the order of the plan. Each process works on a day of
    its own and gets an equal part of the processor cores.
    """
    groups = [
        group
        for group in groups_named(plan, names)
        if (names or group.is_held_back == may_use_held_back)
        and (group.is_recent or not is_corrected)
    ]
    if not may_use_held_back and (held_back := [g.name for g in groups if g.is_held_back]):
        raise HeldBackError(f"The days of {', '.join(held_back)} are held back until the end.")
    cores = sorted(os.sched_getaffinity(0))
    if not 1 <= processes <= len(cores):
        raise ValueError(f"There can be 1 to {len(cores)} processes, one for each core.")
    core_shares = [cores[number::processes] for number in range(processes)]

    def save_day(passages: tuple[Region, Group, date]) -> None:
        _save_day(plan, *passages, program, is_corrected)

    # A program that is started from a thread keeps to the cores of that thread.
    with ThreadPoolExecutor(
        processes, initializer=lambda: os.sched_setaffinity(0, core_shares.pop())
    ) as pool:
        days = [
            (region, group, day)
            for region in plan.regions
            for group in groups
            if region in regions_of(plan, group) and _has_came(region, group)
            for day in sailed_days(region, group)
        ]
        # Going through the results raises the first error of a day.
        for _ in pool.map(save_day, days):
            pass


def _has_came(region: Region, group: Group) -> bool:
    """Without it nothing could be compared, and the days would count as done."""
    missing = [
        model for model in came_models(region) if not came_path(region, group, model).exists()
    ]
    if missing:
        names = " and ".join(missing)
        print(f"Left out {region.name}, {group.name}: the wind that came of {names} is missing.")
    return not missing


def results_folder(region: Region, is_corrected: bool) -> Path:
    """Plans with raw HRRR and with the correction of the site never mix."""
    return (RESULTS / "corrected" if is_corrected else RESULTS) / region.name


def _save_day(
    plan: Plan, region: Region, group: Group, day: date, program: Path, is_corrected: bool
) -> None:
    out = results_folder(region, is_corrected) / f"{day}.jsonl"
    if out.exists():
        return
    if is_corrected:
        _correct_hrrr(region, day)
    lines = sail_day(plan, region, group, day, program, is_corrected)
    out.parent.mkdir(parents=True, exist_ok=True)
    # Written under another name first, so that a stopped run leaves no half file behind.
    part = out.with_suffix(".part")
    part.write_text("".join(f"{json.dumps(line)}\n" for line in lines))
    part.rename(out)
    print(f"Wrote {out}", flush=True)


def corrected_path(region: Region, day: date) -> Path:
    return forecast_path(region, day, "HRRR corrected")


def _correct_hrrr(region: Region, day: date) -> None:
    """Write the HRRR wind that the site uses. Each time, in case its correction has changed."""
    raw = forecast_path(region, day, "HRRR")
    if raw.exists():
        subprocess.run(["node", CORRECT_HRRR, raw, corrected_path(region, day)], check=True)


def sail_day(
    plan: Plan,
    region: Region,
    group: Group,
    day: date,
    program: Path,
    is_corrected: bool = False,
) -> list[dict[str, Any]]:
    """Return one line for each passage and source.

    With the correction the plans use HRRR as on the site. The wind that came stays raw.
    """
    runs = _runs(plan, region, group, day, is_corrected)
    answers = ask(program, [run.question for run in runs])
    members = _member_files(region, day)
    left_out = [
        model
        for model in (*region.models, *region.water)
        if left_out_note(forecast_path(region, day, model)).exists()
    ]
    lines = []
    for run, answer in zip(runs, answers, strict=True):
        about = {
            "region": region.name,
            "group": group.name,
            "is_recent": group.is_recent,
            "is_held_back": group.is_held_back,
            "day": f"{day}",
            "left_out": left_out,
            "days_ahead": run.days_ahead,
            "boat": run.boat,
        }
        lines.append(about | {"source": run.source} | describe_answer(run, answer))
        # One boat a day is enough here, because this takes 51 searches.
        is_its_turn = run.boat == plan.boats[day.toordinal() % len(plan.boats)]
        if run.source == BEST and is_its_turn and members and "problem" not in answer["planned"]:
            safe_hours = _eight_in_ten_hours(program, run.question, answer, members)
            safe_plan = answer["planned"] | {"hours": safe_hours}
            result = describe_answer(run, answer | {"planned": safe_plan})
            lines.append(about | {"source": EIGHT_IN_TEN} | result)
    return lines


def _runs(
    plan: Plan, region: Region, group: Group, day: date, is_corrected: bool = False
) -> list[Run]:
    truths = _truths(region, group)
    names, all_came = tuple(truths), list(truths.values())
    forecasts = _forecasts(region, group, day)
    if is_corrected and forecast_path(region, day, "HRRR").exists():
        forecasts["HRRR"] = [str(corrected_path(region, day))]
    best = _without_left_out([file for files in forecasts.values() for file in files])
    runs = []
    for days_ahead in sailed_days_ahead(region, group):
        waves, current = _water(region, day, days_ahead) if group.is_recent else ([], [])
        for boat in plan.boats:
            question: Question = {
                "boat": str(BOATS / f"{boat}-light.json"),
                "start_unix_s": departure(day, days_ahead).timestamp(),
                "start": region.start,
                "marks": [{"place": mark.place, "side": mark.side} for mark in region.marks],
                "finish": region.finish,
                "waves": waves,
                "current": current,
                "came": all_came,
                "came_shares": list(CAME_SHARES.values()),
                "band": None,
                "is_quick": False,
            }
            for source, wind in {**forecasts, BEST: best}.items():
                runs.append(Run(days_ahead, boat, source, names, question | {"wind": wind}))
            straight = question | {"wind": best, "band": "straight"}
            runs.append(Run(days_ahead, boat, STRAIGHT, names, straight))
            for truth, came in truths.items():
                # It is the best that the boat could do, so there is nothing to sail afterwards.
                perfect = question | {"wind": came, "came": []}
                runs.append(Run(days_ahead, boat, f"Perfect {truth}", (), perfect))
    return runs


def _forecasts(region: Region, group: Group, day: date) -> dict[str, list[str]]:
    if group.is_recent:
        return {model: [str(forecast_path(region, day, model))] for model in region.models}
    # There was no RRFS, and only the ensemble has old forecasts of ECMWF. Member 0 is the one that
    # starts from the best guess of the weather.
    control = _member_files(region, day)[:1] or [str(ensemble_folder(region, day) / "00.wind")]
    hrrr = {"HRRR": [str(forecast_path(region, day, "HRRR"))]} if "HRRR" in region.models else {}
    return {**hrrr, "ECMWF": control}


def _water(region: Region, day: date, days_ahead: int) -> tuple[list[str], list[str]]:
    """Waves and current, the best model first."""
    files = _without_left_out([str(forecast_path(region, day, model)) for model in region.water])
    waves = [file for file in files if "waves" in file]
    current = [file for file in files if "current" in file]
    if region.has_coastal_current:
        folder = coastal_current_folder(region, day, days_ahead)
        # Without any file the name of the first one says what is missing.
        coastal = sorted(folder.glob("*.wind")) or [folder / "00.wind"]
        current = [*map(str, coastal), *current]
    return waves, current


def _without_left_out(files: list[str]) -> list[str]:
    """As on the site, the next best models take over from one whose newest run is too old."""
    return [file for file in files if not left_out_note(Path(file)).exists()]


def _truths(region: Region, group: Group) -> dict[str, list[str]]:
    """The wind that came by each model. Where one ends, the next takes over."""
    models = came_models(region)
    files = [str(came_path(region, group, model)) for model in models]
    return {model: files[index:] for index, model in enumerate(models)}


def _member_files(region: Region, day: date) -> list[str]:
    return [str(file) for file in sorted(ensemble_folder(region, day).glob("*.wind"))]


def _eight_in_ten_hours(
    program: Path, best: Question, answer: Answer, members: list[str]
) -> float | None:
    """The time that the boat keeps in 8 of 10 members, if it stays near the best route.

    Nothing if it does not arrive in enough of them before the forecast ends.
    """
    band = {"around": {"track": answer["track"], "share": CHOICE_BAND_SHARE}}
    near_best = best | {"band": band, "is_quick": True, "came": []}
    answers = ask(program, [near_best | {"wind": [member]} for member in members])
    hours = sorted(answer["planned"].get("hours", math.inf) for answer in answers)
    safe_hours: float = hours[math.ceil(SAFE_SHARE * len(hours)) - 1]
    return None if safe_hours == math.inf else safe_hours


def describe_answer(run: Run, answer: Answer) -> dict[str, Any]:
    planned = answer["planned"]
    if "problem" in planned:
        return {"problem": planned["problem"]}
    return {
        "planned_hours": planned["hours"],
        "planned_faults": _faults(planned),
        "strips": {
            strip: _compare(planned, dict(zip(run.truths, came, strict=True)))
            for strip, came in zip(CAME_SHARES, answer["came"], strict=True)
        },
    }


def _compare(planned: Answer, came: dict[str, Answer]) -> dict[str, Any]:
    """Compare the plan with how the boat sailed in each kind of wind that came."""
    arrived = {truth: outcome for truth, outcome in came.items() if "problem" not in outcome}
    faults = {truth: _faults(outcome) for truth, outcome in arrived.items()}
    is_fair = planned["hours"] is not None and not _faults(planned)
    return {
        "sailed_hours": {truth: outcome["hours"] for truth, outcome in arrived.items()},
        # Above 0 the boat was faster than planned.
        "error": {
            truth: planned["hours"] / outcome["hours"] - 1
            for truth, outcome in arrived.items()
            if is_fair and not faults[truth]
        },
        "not_arrived": {
            truth: outcome["problem"] for truth, outcome in came.items() if "problem" in outcome
        },
        # No crew would sail like that, so these passages have no error and are counted apart.
        "faults": {truth: found for truth, found in faults.items() if found},
    }


def _faults(outcome: Answer) -> dict[str, Any]:
    """What is wrong with the way that the boat went: land, a mark, or a wind without sails."""
    names = ("touches_land", "wrong_side", "without_sails_kn")
    return {name: outcome[name] for name in names if outcome[name] not in (False, [], None)}


def ask(program: Path, questions: list[Question]) -> list[Answer]:
    """Ask all at once, because the program works on them side by side."""
    problems = [_missing_file(question) for question in questions]
    asked = [question for question, problem in zip(questions, problems, strict=True) if not problem]
    finished = subprocess.run(
        [program, "sail-passages"],
        input="".join(f"{json.dumps(question)}\n" for question in asked),
        capture_output=True,
        text=True,
        cwd=REPO,
        check=False,
    )
    if finished.returncode != 0:
        raise RuntimeError(f"{program} stopped: {finished.stderr.strip()}")
    answers = map(json.loads, finished.stdout.splitlines())
    return [{"planned": {"problem": problem}} if problem else next(answers) for problem in problems]


def _missing_file(question: Question) -> str | None:
    files = [question["wind"], question["waves"], question["current"], *question["came"]]
    missing = [Path(file) for group in files for file in group if not Path(file).exists()]
    if not missing:
        return None
    note = left_out_note(missing[0])
    return note.read_text().strip() if note.exists() else f"There is no file {missing[0]}."
