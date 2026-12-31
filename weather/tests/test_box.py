import numpy as np
import pytest

from weather_router_wind.box import Box, crop_to_box, cut
from weather_router_wind.wind_file import FloatArray, LatLonGrid


def globe(first_lon_deg: float) -> tuple[LatLonGrid, FloatArray, FloatArray]:
    grid = LatLonGrid(
        first_lat_deg=90,
        lat_step_deg=-1,
        first_lon_deg=first_lon_deg,
        lon_step_deg=1,
        model_rows=181,
        model_columns=360,
        wraps=True,
    )
    lat_deg, lon_deg = np.meshgrid(90.0 - np.arange(181), first_lon_deg + np.arange(360))
    return grid, lat_deg.T, lon_deg.T


@pytest.mark.parametrize(
    ("first_lon_deg", "west_deg", "east_deg"),
    [
        (-180, 175, -175),  # The grid starts on the date line, like ECMWF's.
        (-180, 175, 185),
        (0, 175, -175),
        (0, -5, 5),
    ],
)
def test_crop_is_one_piece_across_any_seam(
    first_lon_deg: float, west_deg: float, east_deg: float
) -> None:
    grid, lat_deg, lon_deg = globe(first_lon_deg)
    crop = crop_to_box(grid, lat_deg, lon_deg, Box(-1, west_deg, 1, east_deg))
    # 10 degrees plus 3 cells on each side.
    assert crop.columns == 17
    degrees_east_of_box = (cut(lon_deg, crop)[0] - west_deg + 180) % 360 - 180
    np.testing.assert_allclose(degrees_east_of_box, np.arange(-3, 14))
    np.testing.assert_allclose(cut(lat_deg, crop)[:, 0], np.arange(4, -5, -1))


def test_whole_globe_keeps_every_column_once() -> None:
    crop = crop_to_box(*globe(-180), Box(-1, -180, 1, 180))
    assert (crop.first_column, crop.columns) == (0, 360)


def test_upside_down_box_is_refused() -> None:
    with pytest.raises(ValueError, match="South must come first"):
        Box(46.3, -88.3, 41.4, -84.4)
