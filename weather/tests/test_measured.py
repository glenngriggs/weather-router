import numpy as np
import pytest

from weather_router_wind.measured import (
    Places,
    Spread,
    cells,
    distances_nm,
    node_places,
    spread_differences,
    up_directions_deg,
)
from weather_router_wind.wind_file import Crop, LambertGrid, LatLonGrid

SPREAD = Spread(distance_nm=10, trust=0.8)
GRID = LatLonGrid(
    first_lat_deg=43,
    lat_step_deg=-0.5,
    first_lon_deg=-88,
    lon_step_deg=0.5,
    model_rows=20,
    model_columns=20,
    wraps=False,
)
HRRR_GRID = LambertGrid(
    earth_radius_m=6371229,
    tangent_lat_deg=38.5,
    central_lon_deg=-97.5,
    first_lat_deg=21.138123,
    first_lon_deg=-122.719528,
    step_m=3000,
    model_rows=1059,
    model_columns=1799,
)
CROP = Crop(first_row=2, first_column=3, rows=9, columns=8)


def test_a_station_pulls_its_own_grid_point_and_nothing_far_away() -> None:
    nodes = node_places(GRID, CROP)
    station = Places(nodes.lat_deg[:1], nodes.lon_deg[:1])
    correction = spread_differences(np.array([[5.0]]), distances_nm(nodes, station), SPREAD)
    assert correction[0, 0] == pytest.approx(5.0 * SPREAD.trust)
    # The far corner is 4 degrees south of the station, and a file only holds steps of 0.01.
    assert abs(correction[-1, 0]) < 0.005


def test_an_hour_without_a_reading_changes_nothing() -> None:
    differences = np.array([[5.0, np.nan]])
    assert spread_differences(differences, np.array([[0.0]]), SPREAD)[0, 1] == 0


def test_two_stations_that_agree_count_more_than_one() -> None:
    one = spread_differences(np.array([[5.0]]), np.array([[0.0]]), SPREAD)[0, 0]
    two = spread_differences(np.array([[5.0], [5.0]]), np.array([[0.0, 0.0]]), SPREAD)[0, 0]
    assert one < two < 5


def test_full_trust_is_refused() -> None:
    with pytest.raises(ValueError, match="trust"):
        Spread(distance_nm=10, trust=1)


@pytest.mark.parametrize("grid", [GRID, HRRR_GRID])
def test_places_and_cells_match(grid: LatLonGrid | LambertGrid) -> None:
    rows, columns = cells(grid, CROP, node_places(grid, CROP))
    assert rows.reshape(9, 8)[:, 0] == pytest.approx(np.arange(9), abs=1e-6)
    assert columns.reshape(9, 8)[0] == pytest.approx(np.arange(8), abs=1e-6)


def test_the_first_node_of_hrrr_is_where_noaa_says() -> None:
    first = node_places(HRRR_GRID, Crop(0, 0, 2, 2))
    assert first.lat_deg[0] == pytest.approx(HRRR_GRID.first_lat_deg)
    assert first.lon_deg[0] == pytest.approx(HRRR_GRID.first_lon_deg)


def test_columns_lean_towards_the_central_longitude() -> None:
    # The way up the grid is straight, while true north turns towards the pole.
    nodes = node_places(HRRR_GRID, Crop(900, 100, 2, 2))
    way_east = np.radians(nodes.lon_deg[2] - nodes.lon_deg[0]) * np.cos(
        np.radians(nodes.lat_deg[0])
    )
    way_north = np.radians(nodes.lat_deg[2] - nodes.lat_deg[0])
    assert up_directions_deg(HRRR_GRID, nodes.lon_deg)[0] == pytest.approx(
        np.degrees(np.arctan2(way_east, way_north)), abs=0.02
    )
