from datetime import UTC, date, datetime

from weather_router_backtest.forecast_jobs import (
    coastal_current_jobs,
    forecast_jobs,
    started_before,
)
from weather_router_backtest.plan import departure, read_plan, sailing_span

PLAN = read_plan()
RECENT = [group for group in PLAN.groups if group.is_recent]
OLDER = [group for group in PLAN.groups if not group.is_recent]


def test_every_region_has_at_least_60_start_dates() -> None:
    recent_days = [day for group in RECENT for day in group.days]
    assert len(recent_days) == 65
    assert all(day.weekday() < 5 for day in recent_days)
    assert (recent_days[0], recent_days[-1]) == (date(2026, 9, 28), date(2026, 12, 25))


def test_the_older_days_have_every_month_twice() -> None:
    days = [day for group in OLDER for day in group.days]
    assert sorted(day.month for day in days) == sorted([*range(1, 13), *range(1, 13)])
    assert {day.day for day in days} == {15}


def test_every_third_week_and_month_is_held_back() -> None:
    assert [group.is_held_back for group in RECENT[:6]] == [False, False, True] * 2
    assert [group.is_held_back for group in OLDER[:6]] == [False, False, True] * 2


def test_the_loop_has_the_marks_of_the_test_case() -> None:
    loop = next(region for region in PLAN.regions if region.name == "caribbean")
    assert len(loop.marks) == 13
    assert loop.marks[0].side == "port"


def test_a_boat_leaves_two_hours_after_the_forecast_or_some_days_later() -> None:
    assert departure(date(2026, 10, 5), 0) == datetime(2026, 10, 6, 0, tzinfo=UTC)
    assert departure(date(2026, 10, 5), 2) == datetime(2026, 10, 8, 0, tzinfo=UTC)
    lake = PLAN.regions[0]
    _, last_time = sailing_span(lake, (date(2026, 10, 5),), (0, 1, 2))
    assert last_time == datetime(2026, 10, 11, 12, tzinfo=UTC)


def test_a_run_that_was_not_ready_yet_is_not_used() -> None:
    # The run from 18 UTC takes 7 hours, so at 22 UTC the newest one is from 12 UTC.
    before = started_before(date(2026, 10, 5), "ECMWF")
    assert before == datetime(2026, 10, 5, 15, tzinfo=UTC)


def test_the_oldest_forecasts_come_first_and_the_site_has_them_all() -> None:
    jobs = list(forecast_jobs(PLAN, "recent"))
    assert [job.started_before // 86_400 for job in jobs] == sorted(
        job.started_before // 86_400 for job in jobs
    )
    lake_on_monday = [job.model for job in jobs if "lake-michigan/2026-10-05" in job.out]
    assert lake_on_monday == ["HRRR", "RRFS", "ECMWF", "ECMWF waves"]


def test_the_ensemble_is_saved_for_three_days_a_week_and_all_older_days() -> None:
    jobs = [job.out for job in forecast_jobs(PLAN, "ensemble") if "lake-michigan" in job.out]
    assert len(jobs) == 13 * 3 + len(OLDER)


def test_the_coastal_current_is_saved_for_each_departure_by_itself() -> None:
    jobs = [job for job in coastal_current_jobs(PLAN) if "/2026-10-05/" in job.out]
    assert {job.out.split("/")[-3] for job in jobs} == {
        "lake-michigan",
        "new-england",
        "california",
    }
    lake = [job for job in jobs if "lake-michigan" in job.out]
    assert [(job.first_time - lake[0].first_time) // 86_400 for job in lake] == [0, 1, 2]
    assert {job.last_time - job.first_time for job in lake} == {84 * 3600}
