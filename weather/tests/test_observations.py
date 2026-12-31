import json
import math
from datetime import UTC, datetime

import pytest

from weather_router_wind import download, observations
from weather_router_wind.download import DownloadError, MissingFileError
from weather_router_wind.observations import (
    HOUR_S,
    PUBLISHED_URL,
    factor_to_10_m,
    fetch_observations,
    parse_hour_file,
)
from weather_router_wind.stations import parse_stations

NOW = datetime(2026, 12, 31, 8, 40, tzinfo=UTC)
HOUR_8_UNIX_S = 1798704000
TITLES = "#STN YY MM DD hh mm WDIR WSPD GST\n#txt yr mo dy hr mn degT m/s m/s\n"
HEIGHTS = (
    "STATION SITE AIR_TEMP ANEMOMETER\n"
    "44013 0 3.4 3.2\nSGNW3 175.9 NA 23.8\nNONE1 0 3 NA\nHIGH1 0 3 61\n"
)
STATIONS = "# STATION_ID | OWNER\n" + "".join(
    f"{station_id}|N|Buoy||A &amp; B||42.346 N 70.651 W (42&#176;20'46\" N)|E| |\n"
    for station_id in ("44013", "sgnw3", "none1", "high1")
)


@pytest.mark.parametrize(("height_m", "factor"), [(3.2, 1.110), (3.8, 1.092), (4.1, 1.084)])
def test_height_correction_matches_the_one_of_ndbc(height_m: float, factor: float) -> None:
    assert factor_to_10_m(height_m) == pytest.approx(factor, abs=0.001)
    assert factor_to_10_m(10) == 1
    assert factor_to_10_m(24) < 1


@pytest.mark.parametrize(
    ("direction", "speed", "expected"),
    [
        ("310", "10.0", (10.0, 310)),
        ("MM", "10.0", (10.0, None)),
        ("999", "10.0", (10.0, None)),
        ("VRB", "1.5", (1.5, None)),
        ("0", "0.0", (0.0, None)),
        ("310", "MM", None),
        ("999", "99.0", None),
    ],
)
def test_missing_values_are_never_read_as_wind(
    direction: str, speed: str, expected: tuple[float, int | None] | None
) -> None:
    text = f"{TITLES}44013 2026 12 31 07 50 {direction} {speed} MM\n"
    found = [(reading.speed_m_per_s, reading.from_deg) for _, reading in parse_hour_file(text)]
    assert found == ([] if expected is None else [expected])


def test_other_columns_are_refused() -> None:
    with pytest.raises(ValueError, match="does not start with the columns"):
        list(parse_hour_file("#STN YY MM DD hh mm WSPD WDIR GST\n"))


def fake_ndbc(monkeypatch: pytest.MonkeyPatch, rows: str, published: str | None = None) -> None:
    def read_file(url: str) -> bytes:
        if url == PUBLISHED_URL:
            if published is None:
                raise MissingFileError(f"{url} answered 404 Not Found.")
            return published.encode()
        name = url.rpartition("/")[2]
        if name == "station_table.txt":
            return STATIONS.encode()
        if name in ("buoyht.txt", "cmanht.txt", "non_ndbc_heights.txt"):
            return HEIGHTS.encode()
        return (TITLES + (rows if name == "hour_07.txt" else "")).encode()

    monkeypatch.setattr(download, "read_file", read_file)
    monkeypatch.setattr(observations, "PAUSE_S", 0)


def test_each_hour_gets_its_nearest_reading(monkeypatch: pytest.MonkeyPatch) -> None:
    rows = (
        "44013 2026 12 31 07 46 330 2.0 MM\n"
        "44013 2026 12 31 07 50 310 9.0 MM\n"
        "44013 2026 12 31 07 30 300 5.0 MM\n"
        "44013 2026 12 31 07 10 290 7.0 MM\n"
        "44013 2026 12 31 07 00 280 6.0 MM\n"
        "NONE1 2026 12 31 07 00 280 6.0 MM\n"
    )
    fake_ndbc(monkeypatch, rows)
    result = fetch_observations(NOW)
    content = json.loads(result.json_text)
    (station,) = content["stations"]
    assert (station["id"], station["name"], station["lon_deg"]) == ("44013", "A & B", -70.651)
    assert len(station["speed_kn"]) == len(station["from_deg"]) == 48
    assert content["first_hour_unix_s"] + 47 * HOUR_S == HOUR_8_UNIX_S
    assert station["from_deg"][-3:] == [None, 280, 310]
    kn_at_10_m = 6 * 3600 / 1852 * math.log(1e5) / math.log(3.2e4)
    assert station["speed_kn"][-2] == pytest.approx(kn_at_10_m, abs=0.05)
    assert result.newest_hour_unix_s == HOUR_8_UNIX_S
    assert result.problem is None
    assert [left_out["id"] for left_out in content["left_out"]] == ["NONE1"]


def test_day_before_comes_from_the_published_file(monkeypatch: pytest.MonkeyPatch) -> None:
    published = {
        # This starts one hour before the 48 wanted ones.
        "first_hour_unix_s": HOUR_8_UNIX_S - 48 * HOUR_S,
        "stations": [
            {"id": "44013", "speed_kn": [float(i) for i in range(48)], "from_deg": [90] * 48}
        ],
    }
    fake_ndbc(monkeypatch, "44013 2026 12 31 07 00 280 0.0 MM\n", json.dumps(published))
    (station,) = json.loads(fetch_observations(NOW).json_text)["stations"]
    assert station["speed_kn"] == [*(float(i) for i in range(1, 47)), 0.0, None]


def test_old_readings_keep_their_time_when_ndbc_is_down(monkeypatch: pytest.MonkeyPatch) -> None:
    first_hour_unix_s = HOUR_8_UNIX_S - 47 * HOUR_S
    station = {"id": "44013", "speed_kn": [5.0, 6.0], "from_deg": [90, 90]}
    published = {"first_hour_unix_s": first_hour_unix_s, "stations": [station]}
    fake_ndbc(monkeypatch, "", json.dumps(published))
    assert fetch_observations(NOW).newest_hour_unix_s == first_hour_unix_s + HOUR_S


def test_sensor_that_got_stuck_is_left_out(monkeypatch: pytest.MonkeyPatch) -> None:
    works = "".join(f"44013 2026 12 30 {hour} 00 90 {hour}.0 MM\n" for hour in range(12, 24))
    got_stuck = "SGNW3 2026 12 30 11 00 90 4.0 MM\n" + "".join(
        f"SGNW3 2026 12 30 {hour} 00 90 5.0 MM\n" for hour in range(12, 24)
    )
    fake_ndbc(monkeypatch, works + got_stuck)
    content = json.loads(fetch_observations(NOW).json_text)
    assert [station["id"] for station in content["stations"]] == ["44013"]
    reason = "its reading did not change for 12 hours"
    assert content["left_out"] == [{"id": "SGNW3", "reason": reason}]


@pytest.mark.parametrize("damage", [None, "", TITLES + "44013 2026 12\n"])
def test_one_bad_file_does_not_lose_the_others(
    monkeypatch: pytest.MonkeyPatch, damage: str | None
) -> None:
    fake_ndbc(monkeypatch, "44013 2026 12 31 07 00 280 6.0 MM\n", published="not json")
    read_file = download.read_file

    def read_with_one_bad(url: str) -> bytes:
        if not url.endswith("hour_03.txt"):
            return read_file(url)
        if damage is None:
            raise DownloadError(f"{url} answered 503.")
        return damage.encode()

    monkeypatch.setattr(download, "read_file", read_with_one_bad)
    result = fetch_observations(NOW)
    assert len(json.loads(result.json_text)["stations"]) == 1
    assert result.problem == "1 of 24 files could not be read"


def test_sensor_on_a_high_hill_is_left_out(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_ndbc(monkeypatch, "44013 2026 12 31 07 00 280 6.0 MM\nHIGH1 2026 12 31 07 00 280 6.0 MM\n")
    content = json.loads(fetch_observations(NOW).json_text)
    assert [left_out["id"] for left_out in content["left_out"]] == ["HIGH1"]


def test_south_and_west_are_negative() -> None:
    text = "51WH0|N|Buoy||Far south||10.500 S 150.250 W (10)|E| |\n"
    station = parse_stations(text, {})["51WH0"]
    assert (station.lat_deg, station.lon_deg) == (-10.5, -150.25)
