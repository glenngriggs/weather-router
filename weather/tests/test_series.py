"""The files here are written by the library of the format and read back from disk."""

from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pytest
from omfiles import OmFileWriter

from weather_router_wind import series as series_module
from weather_router_wind.box import Box, crop_rows_to_box
from weather_router_wind.download import ByteRange
from weather_router_wind.series import ECMWF_SERIES, HRRR_SERIES, fetch_series
from weather_router_wind.wind_file import (
    Crop,
    FloatArray,
    LatLonGrid,
    ReducedGaussianGrid,
    RowCrop,
    encode_wind_file,
    unpack,
)

STEPS = 4
FIRST_TIME = datetime(1970, 1, 1, 6, tzinfo=UTC)
"""Step 6 of the series, which is step 2 of file 1."""


class ReaderOnDisk:
    def __init__(self, path: str) -> None:
        self._content = Path(path).read_bytes()

    def read(self, byte_range: ByteRange) -> bytes:
        assert byte_range.last is not None
        return self._content[byte_range.first : byte_range.last + 1]


@pytest.fixture
def archive(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setattr(series_module, "ARCHIVE", str(tmp_path))
    monkeypatch.setattr(series_module, "PAUSE_S", 0)
    monkeypatch.setattr(series_module, "PartsReader", ReaderOnDisk)
    monkeypatch.setattr(series_module, "file_size", lambda path: Path(path).stat().st_size)
    return tmp_path


def write_file(archive: Path, name: str, number: int, values: FloatArray) -> None:
    path = archive / f"{name}/chunk_{number}.om"
    path.parent.mkdir(parents=True, exist_ok=True)
    writer = OmFileWriter(str(path))
    chunks = [min(size, 3) for size in values.shape]
    variable = writer.write_array(values.astype(np.float32), chunks, 20, 0, name="values")
    writer.close(variable)


def values_of(step: FloatArray, cell: FloatArray) -> FloatArray:
    """The wind says where it comes from: the tenths are the step and the rest is the cell."""
    values: FloatArray = cell[:, np.newaxis] + step[np.newaxis, :] / 10
    return values


@pytest.mark.parametrize("is_flat", [True, False])
def test_a_crop_over_two_files_and_the_date_line(archive: Path, is_flat: bool) -> None:
    grid = LatLonGrid(
        first_lat_deg=-20,
        lat_step_deg=10,
        first_lon_deg=-180,
        lon_step_deg=30,
        model_rows=5,
        model_columns=12,
        wraps=True,
    )
    coarse = replace(HRRR_SERIES, folder="made_up", steps_per_file=STEPS, grid=grid)
    cells = np.arange(5.0 * 12)
    for number in (1, 2):
        steps = np.arange(4.0) + number * STEPS
        for variable, sign in (("wind_u_component_10m", 1), ("wind_v_component_10m", -1)):
            values = sign * values_of(steps, cells)
            shaped = values if is_flat else values.reshape(5, 12, STEPS)
            write_file(archive, f"made_up/{variable}", number, shaped)

    # Three rows of margin are 30 degrees, which is one column.
    wind = fetch_series(
        coarse, FIRST_TIME, datetime(1970, 1, 1, 9, tzinfo=UTC), Box(-1, 179, 1, -179)
    )

    assert isinstance(wind.crop, Crop)
    assert (wind.crop.first_row, wind.crop.rows) == (0, 5)
    assert (wind.crop.first_column, wind.crop.columns) == (11, 3)
    columns = np.array([11, 0, 1])
    assert wind.valid_times_unix_s == [6 * 3600, 7 * 3600, 8 * 3600, 9 * 3600]
    for step in range(STEPS):
        expected = 2 * 12 + columns + (6 + step) / 10
        np.testing.assert_allclose(wind.wind_u_m_per_s[step, 2], expected, atol=0.03)
        np.testing.assert_allclose(wind.wind_v_m_per_s[step, 2], -expected, atol=0.03)
    header, _ = unpack(encode_wind_file(wind))
    assert [variable["name"] for variable in header["variables"]] == ["wind_u", "wind_v"]


def test_a_reduced_grid_keeps_its_own_points(archive: Path) -> None:
    grid = ReducedGaussianGrid(n=4)
    small = replace(ECMWF_SERIES, folder="made_up", steps_per_file=STEPS, grid=grid)
    # The rows have 20, 24, 28, 32, 32, 28, 24 and 20 points.
    cells = np.arange(208.0)
    values = values_of(np.arange(4.0) + STEPS, cells)
    for variable in ("wind_u_component_10m", "wind_v_component_10m"):
        write_file(archive, f"made_up/{variable}", 1, values[np.newaxis])

    wind = fetch_series(small, FIRST_TIME, FIRST_TIME, Box(80, -2, 82, 2))

    header, _ = unpack(encode_wind_file(wind))
    rows = header["grid"]["row_crops"]
    assert (header["grid"]["kind"], header["grid"]["n"]) == ("reduced_gaussian", 4)
    assert header["grid"]["first_row"] == 0
    # Longitude 0 is the first point, so three points of margin start 4 before the end.
    assert rows[0] == {"first_point": 16, "points": 9}
    expected = np.array([16, 17, 18, 19, 0, 1, 2, 3, 4]) + 0.6
    np.testing.assert_allclose(wind.wind_u_m_per_s[0, 0, :9], expected, atol=0.03)
    second = 20 + (rows[1]["first_point"] + np.arange(4)) % 24 + 0.6
    np.testing.assert_allclose(wind.wind_u_m_per_s[0, 0, 9:13], second, atol=0.03)


def test_the_points_agree_with_the_reader_of_the_site() -> None:
    crops = crop_rows_to_box(ReducedGaussianGrid(n=1280), Box(41.3, -88.3, 46.4, -84.2))

    # The site takes one row and one point of margin instead of three. Its file for this box has 77
    # rows from row 618, and there 33 points from point 1879.
    assert (crops.first_row, len(crops.row_crops)) == (616, 81)
    assert crops.row_crops[2] == RowCrop(1877, 37)


def test_times_in_the_wrong_order_are_refused() -> None:
    with pytest.raises(ValueError, match="is before the first one"):
        fetch_series(
            HRRR_SERIES, FIRST_TIME, datetime(1970, 1, 1, tzinfo=UTC), Box(42, -88, 43, -87)
        )
