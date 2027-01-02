"""Writes the tables of docs/BACKTEST.md from the results. The numbers are explained there.

Passages of one week have much the same weather. So every range comes from drawing whole weeks again
and again, never single passages. On older days each month has one day, and the months are drawn.
"""

import json
import math
import re
from collections import Counter
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from typing import Any

import numpy as np
from numpy.typing import NDArray

from weather_router_backtest import run
from weather_router_backtest.past_weather import came_models
from weather_router_backtest.plan import Plan, Region
from weather_router_backtest.run import BEST, CAME_SHARES, EIGHT_IN_TEN, SAFE_SHARE, STRAIGHT

CLOSE = 0.1
"""The bar of 10 percent, the same as for the boats."""
DRAWS = 1000
RANGE_PERCENT = (5, 95)
FEWEST_WEEKS = 3
"""With fewer weeks to draw from, a range would look far too narrow."""
MINUTES_PER_HOUR = 60
CREWS = {"10 percent": "crew adapts (10 %)", "3 percent": "strict crew (3 %)"}
NOT_COMPARED_YET = "The wind that came has not been compared with stations here yet."
NOTES = {
    "lake-michigan": "On the water both versions of the wind that came are about 15 percent too "
    "light. So the sailed times are too long, and plans look too hopeful.",
    "new-england": "At the buoys both versions of the wind that came are about 4 percent too "
    "light. So plans look a little too hopeful.",
    "newport-bermuda": "At the buoys the HRRR version of the wind that came is about 4 percent too "
    "light and the ECMWF version 1 percent. So plans look a little too hopeful.",
    "florida-bahamas": "At three stations, all more than 50 miles from the course, the HRRR "
    "version of the wind that came is about 6 percent too light and the ECMWF version 18 percent. "
    "Nothing measured the wind on the way.",
    "california": "At the buoys the HRRR version of the wind that came is about 7 percent too "
    "light and the ECMWF version 5 percent. The plans use HRRR without the correction that the "
    "site has here now, and its forecast was 9 percent too strong. Both make plans look too "
    "hopeful.",
    "caribbean": "Do not compare these numbers with the other regions. The wind that came is only "
    "ECMWF's, and Best has no HRRR here. At the one buoy, west of Guadeloupe, the wind that came "
    "is about 3 percent too light.",
    "pacific": "Do not compare these numbers with the other regions. The plans and the wind that "
    "came are both from ECMWF at 0.25 degree. At four buoys around Hawaii the wind that came is "
    "about 3 percent too light. Nothing measured the wind on most of the way.",
}
FAULTS = {
    "touches_land": "touches land",
    "wrong_side": "passes a mark on the wrong side",
    "without_sails_kn": "needs sails that the boat does not have",
}

Line = dict[str, Any]
"""One line of the results, for one passage and source."""
FloatArray = NDArray[np.float64]
IntArray = NDArray[np.int64]
Statistic = Callable[[FloatArray], float]


@dataclass(frozen=True)
class Passage:
    week: str
    """Or the month of an older day."""
    days_ahead: int
    lines: dict[str, Line]
    """By source."""


@dataclass(frozen=True)
class Numbers:
    """One number for each passage."""

    error: FloatArray
    error_min: FloatArray
    lost_min: FloatArray
    gained_min: FloatArray


@dataclass(frozen=True)
class Row:
    days_ahead: int
    name: str
    truth: str
    draws: list[IntArray]
    of_strips: list[Numbers]
    minus: list[Numbers] | None = None
    """The numbers of another source, if the row is the difference between two."""

    @property
    def about(self) -> list[str]:
        return [f"{self.days_ahead}", self.name, self.truth]

    def cells(self, field: str, statistic: Statistic, form: str) -> list[str]:
        """One for each strip."""
        others = (
            [getattr(numbers, field) for numbers in self.minus]
            if self.minus
            else [None] * len(self.of_strips)
        )
        return [
            _cell(ours, theirs, statistic, self.draws, form)
            for ours, theirs in zip(
                [getattr(numbers, field) for numbers in self.of_strips], others, strict=True
            )
        ]


def report(plan: Plan, is_held_back: bool, is_corrected: bool = False) -> str:
    """Return Markdown. The held back days never mix with the others."""
    blocks = []
    for region in plan.regions:
        blocks.append(f"### {region.title}")
        lines = _read_lines(region, is_held_back, is_corrected)
        if not lines:
            blocks.append("No results yet.")
            continue
        # The notes are about the plans with raw HRRR in the open weeks.
        is_noted = region.name in NOTES and not is_held_back and not is_corrected
        blocks.append(f"**{NOTES[region.name] if is_noted else NOT_COMPARED_YET}**")
        for is_recent, title in ((True, "Recent days"), (False, "Older days")):
            if of_kind := [line for line in lines if line["is_recent"] == is_recent]:
                blocks += [f"#### {region.title}: {title}", *_report_days(region, of_kind)]
    return "\n\n".join(blocks) + "\n"


def _read_lines(region: Region, is_held_back: bool, is_corrected: bool) -> list[Line]:
    files = sorted(run.results_folder(region, is_corrected).glob("*.jsonl"))
    lines = (json.loads(line) for file in files for line in file.read_text().splitlines())
    return [line for line in lines if line["is_held_back"] == is_held_back]


@dataclass(frozen=True)
class Arrival:
    """How much closer the arrival of one source was than that of Best, all departures together."""

    days: set[str]
    passages: int
    points: dict[str, float]
    """Average size of the error of Best minus that of the other source, for each kind of wind that
    came and each crew. Above 0 the other source was closer."""


def compare_with_best(
    region: Region, other: str, is_held_back: bool, is_corrected: bool = True
) -> Arrival:
    lines = [line for line in _read_lines(region, is_held_back, is_corrected) if line["is_recent"]]
    truths = came_models(region)
    fair = [passage for passage in _passages(lines) if _is_fair(passage, [BEST, other], truths)]
    return Arrival(
        days={line["day"] for line in lines},
        passages=len(fair),
        points={
            f"{truth} wind, {CREWS[strip]}": 100
            * (
                _mean_size(_numbers(fair, BEST, strip, truth).error)
                - _mean_size(_numbers(fair, other, strip, truth).error)
            )
            for truth in truths
            for strip in CAME_SHARES
            if fair
        },
    )


def _report_days(region: Region, lines: list[Line]) -> Iterator[str]:
    days = {line["day"]: line["left_out"] for line in lines}
    yield f"{len(days)} days in {len({line['group'] for line in lines})} weeks or months."
    for model, count in Counter(model for left_out in days.values() for model in left_out).items():
        yield f"{model} was too old on {count} of these days, so the boat was planned without it."
    passages = _passages(lines)
    truths = came_models(region)
    sources = {line["source"] for line in lines}
    models = [model for model in region.models if model in sources]
    if len(region.models) == 1:
        yield f"Best is {region.models[0]} alone here, so there is nothing to compare it with."
        yield from _compare_sources(passages, [BEST], truths)
    else:
        yield from _compare_sources(passages, [BEST, *models], truths)
    if len(models) > 1:
        for model in models:
            yield from _compare_sources(passages, [BEST, model], truths)
    yield "##### How often the boat arrived within the 8 in 10 time"
    yield _eight_in_ten(passages, truths)
    yield "##### Counted apart"
    yield _counted_apart(lines)


def _passages(lines: list[Line]) -> list[Passage]:
    passages: dict[tuple[str, int, str], Passage] = {}
    for line in lines:
        key = (line["day"], line["days_ahead"], line["boat"])
        passage = passages.setdefault(key, Passage(line["group"], line["days_ahead"], {}))
        passage.lines[line["source"]] = line
    return list(passages.values())


def _compare_sources(
    passages: list[Passage], sources: list[str], truths: tuple[str, ...]
) -> Iterator[str]:
    """Compare them on the passages that each of them answers and sails without a fault.

    The straight way and the routes on the wind that came have to be there too, because the time
    gained and the time lost are measured from them.
    """
    first_names, last_name = ", ".join(sources[:-1]), sources[-1]
    yield (
        f"##### {first_names} and {last_name}, where all of them have an answer"
        if first_names
        else f"##### {last_name}, where it has an answer"
    )
    rows: list[Row] = []
    for days_ahead in sorted({passage.days_ahead for passage in passages}):
        leaving = [passage for passage in passages if passage.days_ahead == days_ahead]
        fair = [passage for passage in leaving if _is_fair(passage, sources, truths)]
        if fair:
            rows += _rows(days_ahead, fair, sources, truths)
        else:
            yield f"{days_ahead} days ahead there is no such passage."
    if not rows:
        return
    about = ["Days ahead", "Source", "Sailed in"]
    main = [
        *about,
        "Passages",
        *(f"Error, {crew}" for crew in CREWS.values()),
        "Time lost in minutes, crew adapts (10 %): **at least this much**",
        "Time lost in minutes, strict crew (3 %)",
        "Minutes gained against the straight way, a bit too few (10 % / 3 %)",
    ]
    yield _table(
        main,
        [
            [
                *row.about,
                f"{len(row.of_strips[0].error)}",
                *row.cells("error", _middle, "+.1%"),
                *row.cells("lost_min", _mean, "+.0f"),
                " / ".join(row.cells("gained_min", _mean, "+.0f")),
            ]
            for row in rows
        ],
    )
    sizes = [
        *about,
        *(f"Average size of the error, {crew}" for crew in CREWS.values()),
        *(f"The same in minutes, {crew}" for crew in CREWS.values()),
        *(f"Within 10 percent, {crew}" for crew in CREWS.values()),
    ]
    yield _table(
        sizes,
        [
            [
                *row.about,
                *row.cells("error", _mean_size, ".1%"),
                *row.cells("error_min", _mean_size, ".0f"),
                *row.cells("error", _share_close, ".0%"),
            ]
            for row in rows
        ],
    )


def _is_fair(passage: Passage, sources: list[str], truths: tuple[str, ...]) -> bool:
    perfect = [f"Perfect {truth}" for truth in truths]
    lines = passage.lines
    return all(_is_real(lines.get(source), truths) for source in [*sources, STRAIGHT]) and all(
        _is_real(lines.get(source), ()) for source in perfect
    )


def _rows(
    days_ahead: int, passages: list[Passage], sources: list[str], truths: tuple[str, ...]
) -> Iterator[Row]:
    """One for each source and wind that came, and the difference if there are two sources."""
    draws = _draw_weeks([passage.week for passage in passages])
    for truth in truths:
        numbers = [
            [_numbers(passages, source, strip, truth) for strip in CAME_SHARES]
            for source in sources
        ]
        for source, of_source in zip(sources, numbers, strict=True):
            yield Row(days_ahead, source, truth, draws, of_source)
        if len(sources) == 2:
            yield Row(days_ahead, " minus ".join(sources), truth, draws, *numbers)


def _is_real(line: Line | None, truths: tuple[str, ...]) -> bool:
    """Whether a crew could sail the plan, and got there in each strip and each wind that came."""
    return (
        line is not None
        and "problem" not in line
        and not line["planned_faults"]
        and all(truth in strip["error"] for strip in line["strips"].values() for truth in truths)
    )


def _numbers(passages: list[Passage], source: str, strip: str, truth: str) -> Numbers:
    def planned_hours(name: str) -> FloatArray:
        return np.array([passage.lines[name]["planned_hours"] for passage in passages])

    def sailed_hours(name: str) -> FloatArray:
        strips = [passage.lines[name]["strips"][strip] for passage in passages]
        return np.array([sailed["sailed_hours"][truth] for sailed in strips])

    planned, sailed = planned_hours(source), sailed_hours(source)
    return Numbers(
        error=planned / sailed - 1,
        error_min=(planned - sailed) * MINUTES_PER_HOUR,
        lost_min=(sailed - planned_hours(f"Perfect {truth}")) * MINUTES_PER_HOUR,
        gained_min=(sailed_hours(STRAIGHT) - sailed) * MINUTES_PER_HOUR,
    )


def _middle(values: FloatArray) -> float:
    return float(np.median(values))


def _mean(values: FloatArray) -> float:
    return float(values.mean())


def _mean_size(values: FloatArray) -> float:
    return float(np.abs(values).mean())


def _share_close(errors: FloatArray) -> float:
    return float((np.abs(errors) <= CLOSE).mean())


def _draw_weeks(weeks: list[str]) -> list[IntArray]:
    """Return the places of the passages in each draw of whole weeks, or nothing if too few."""
    names = np.array(weeks)
    of_week = [np.flatnonzero(names == name) for name in np.unique(names)]
    if len(of_week) < FEWEST_WEEKS:
        return []
    drawn = np.random.default_rng(0).integers(len(of_week), size=(DRAWS, len(of_week)))
    return [np.concatenate([of_week[week] for week in draw]) for draw in drawn]


def _cell(
    values: FloatArray,
    others: FloatArray | None,
    statistic: Statistic,
    draws: list[IntArray],
    form: str,
) -> str:
    """Return the number, or its difference to the others, and where 9 in 10 draws lie."""

    def number(places: IntArray | slice) -> float:
        other = 0.0 if others is None else statistic(others[places])
        return statistic(values[places]) - other

    signed = form if others is None or form.startswith("+") else f"+{form}"
    cell = f"{number(slice(None)):{signed}}"
    if not draws:
        return cell
    low, high = np.percentile([number(places) for places in draws], RANGE_PERCENT)
    return f"{cell} ({low:{signed}} to {high:{signed}})"


def _eight_in_ten(passages: list[Passage], truths: tuple[str, ...]) -> str:
    """A boat that did not arrive before the wind ends was late. One with a fault does not count."""
    header = ["Days after the forecast", "Sailed in", *CREWS.values()]
    rows = []
    for name, wanted in [
        *((f"{days}", [days]) for days in sorted({passage.days_ahead for passage in passages})),
        ("all", sorted({passage.days_ahead for passage in passages})),
    ]:
        safe = [
            (passage.week, passage.lines[EIGHT_IN_TEN])
            for passage in passages
            if passage.days_ahead in wanted and _has_time(passage.lines.get(EIGHT_IN_TEN))
        ]
        for truth in truths:
            cells = []
            for strip in CAME_SHARES:
                sailed = [
                    (week, line["strips"][strip]["sailed_hours"].get(truth, math.inf), line)
                    for week, line in safe
                    if truth not in line["strips"][strip]["faults"]
                ]
                in_time = np.array([hours <= line["planned_hours"] for _, hours, line in sailed])
                if not len(in_time):
                    cells.append("none")
                    continue
                draws = _draw_weeks([week for week, _, _ in sailed])
                share = _cell(in_time.astype(float), None, _mean, draws, ".0%")
                cells.append(f"{in_time.sum()} of {len(in_time)}, {share}")
            rows.append([name, truth, *cells])
    return f"It should be {SAFE_SHARE:.0%}.\n\n{_table(header, rows)}"


def _has_time(line: Line | None) -> bool:
    return line is not None and line["planned_hours"] is not None and not line["planned_faults"]


def _counted_apart(lines: list[Line]) -> str:
    """Count the passages without an answer and those that no crew would sail, with the reason."""
    counts = Counter(
        (line["days_ahead"], line["source"], reason) for line in lines for reason in _reasons(line)
    )
    asked = Counter((line["days_ahead"], line["source"]) for line in lines)
    rows = [
        [f"{days_ahead}", source, reason, f"{count} of {asked[days_ahead, source]}"]
        for (days_ahead, source, reason), count in sorted(counts.items())
    ]
    if not rows:
        return "Every passage had an answer, arrived and had no fault."
    return _table(["Days after the forecast", "Source", "What happened", "Passages"], rows)


def _reasons(line: Line) -> Iterator[str]:
    if "problem" in line:
        # Only the name of a missing file matters, not its folder.
        yield f"no answer: {re.sub('/.*/', '', line['problem'])}"
        return
    if line["planned_hours"] is None:
        yield "no 8 in 10 time: too few members arrive before the forecast ends"
    for fault in line["planned_faults"]:
        yield f"the plan {FAULTS[fault]}"
    for strip, sailed in line["strips"].items():
        for truth in sailed["not_arrived"]:
            yield f"did not arrive, {CREWS[strip]}, {truth}"
        for truth, faults in sailed["faults"].items():
            for fault in faults:
                yield f"the boat {FAULTS[fault]}, {CREWS[strip]}, {truth}"


def _table(header: list[str], rows: list[list[str]]) -> str:
    return "\n".join(f"| {' | '.join(row)} |" for row in [header, ["---"] * len(header), *rows])
