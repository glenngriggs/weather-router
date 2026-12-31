# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy", "omfiles", "s3fs", "weather-router-map", "weather-router-wind"]
#
# [tool.uv.sources]
# weather-router-map = { path = "../../../map", editable = true }
# weather-router-wind = { path = "../../../weather", editable = true }
# ///
"""Makes the waves for the races that were sailed.

Run it with: uv run --script boats/races/tools/race_waves.py {buoys,model,score,write}
buoys  gets the measured waves of the buoys near each race from NDBC
model  gets the waves of ERA5 for each race
score  compares both kinds of waves with the buoys
write  writes <race>.waves next to each race file

There are two kinds of waves. ERA5 is ECMWF's look back at the weather since 1940, on a grid of
half a degree, in the open bucket of Open-Meteo. The finer wave model of ECMWF is only there
since the end of 2025. The other kind is worked out from the wind of the race and the way over
open water, in wave_growth.py. Which one a region gets was decided by the scores.
Race results play no part in it.
"""

import argparse
import re
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import UTC, datetime

import numpy as np
import s3fs
from correct_race_wind import (
    WindFile,
    event_of,
    model_wind_at,
    race_files,
    read_wind_file,
    stations_on_grid,
)
from fetch_race_wind import WEATHER
from ndbc_stations import FloatArray, Station, find_file, read_waves
from numpy.typing import NDArray
from omfiles import OmFileReader
from open_water import WaterMap, fetches_m, make_water_map
from wave_growth import local_waves
from weather_router_wind.measured import Places, distances_nm, node_places
from weather_router_wind.wind_file import Crop, LatLonGrid, WaveForecast, encode_wave_file

BoolArray = NDArray[np.bool_]

ERA5 = "openmeteo/data/copernicus_era5_ocean"
ERA5_STEP_DEG = 0.5
# Bays without a point of their own take the nearest one, which can lie outside the box.
ERA5_MARGIN_DEG = 1.0
# The archive has whole years first and pieces of 21 days after that.
LAST_WHOLE_YEAR = 2022
# The archive has the energy period for all years, but the peak period only until 2024. This is
# the first over the second in the spectrum of Bretschneider, which the boats' wave drag uses.
ENERGY_PERIOD_SHARE = 0.857
HOURS_PER_PIECE = 504
HOUR_S = 3600
ERA5_FILES = WEATHER / "era5"

BUOY_NAME = re.compile(r"4\d{4}")

# South, west, north and east edge. The first box that holds a place counts.
REGIONS = {
    "San Francisco": (36.0, -125.0, 40.0, -121.0),
    "ocean off Cape Flattery": (46.0, -130.0, 52.0, -124.5),
    "Salish Sea": (46.0, -124.5, 52.0, -121.0),
    "Great Lakes": (41.0, -95.0, 50.0, -75.0),
    "Denmark": (53.0, 8.0, 58.0, 14.0),
}

# The kind with the better scores at the buoys of each region. In the Salish Sea it was close:
# the waves from the wind have the better height, direction and high waves, but too short a
# period, because they lack the swell of Juan de Fuca. Denmark has no buoy in the archive, and
# got the same kind because its waters are as narrow.
KIND_OF_WAVES = {
    "San Francisco": "ERA5",
    "ocean off Cape Flattery": "ERA5",
    "Salish Sea": "wind",
    "Great Lakes": "ERA5",
    "Denmark": "wind",
}
MODEL_NAMES = {"ERA5": "ERA5 waves", "wind": "waves from local wind"}
ERA5_URL = "https://openmeteo.s3.amazonaws.com/data/copernicus_era5_ocean/"

FINE_STEP_NM = 1.0
COARSE_STEP_NM = 2.0
LARGEST_FINE_HEIGHT_DEG = 3.0


@dataclass(frozen=True)
class BuoyWaves:
    """Buoy hours of one race: height, peak period and direction in columns."""

    race: str
    buoy: list[str]
    region: list[str]
    time_unix_s: list[int]
    measured: FloatArray
    era5: FloatArray
    local: FloatArray


def main() -> None:
    parser = argparse.ArgumentParser(description=(__doc__ or "").partition("\n")[0])
    parser.add_argument("command", choices=["buoys", "model", "score", "write"])
    commands: dict[str, Callable[[], None]] = {
        "buoys": _get_buoys,
        "model": _get_era5,
        "score": _score,
        "write": _write,
    }
    commands[parser.parse_args().command]()


def _get_buoys() -> None:
    for path in race_files():
        file = read_wind_file(path)
        waves = {buoy.name: read_waves(buoy, file.times_unix_s) for buoy in _buoys(file)}
        with_waves = [name for name, wave in waves.items() if not np.isnan(wave[:, 0]).all()]
        print(f"{path.stem}: {' '.join(with_waves) or 'no waves'}", flush=True)


def _buoys(file: WindFile) -> list[Station]:
    """A buoy needs no rule for hills and shelter, because its waves are those of its place."""
    ends = [datetime.fromtimestamp(file.times_unix_s[index], UTC) for index in (0, -1)]
    return [
        station
        for station in stations_on_grid(file)
        if BUOY_NAME.fullmatch(station.name) and any(find_file(station, end) for end in ends)
    ]


def _get_era5() -> None:
    files = s3fs.S3FileSystem(anon=True, config_kwargs={"user_agent": "weather-router/0.1"})
    ERA5_FILES.mkdir(exist_ok=True)
    for path in race_files():
        target = ERA5_FILES / f"{path.stem}.npz"
        if target.exists():
            continue
        file = read_wind_file(path)
        south, west, north, east = file_box(file)
        rows = _era5_window(south + 90, north + 90)
        columns = _era5_window(west + 180, east + 180)
        height, period, from_deg = (
            _read_era5(files, variable, file.times_unix_s, rows, columns)
            for variable in ("wave_height", "wave_period", "wave_direction")
        )
        lat_deg = np.arange(rows.start, rows.stop) * ERA5_STEP_DEG - 90
        lon_deg = np.arange(columns.start, columns.stop) * ERA5_STEP_DEG - 180
        np.savez_compressed(
            target, lat=lat_deg, lon=lon_deg, height=height, energy_period=period, from_deg=from_deg
        )
        print(f"{path.stem}: {np.isfinite(height[0]).sum()} points on water", flush=True)


def _era5_window(first_deg: float, last_deg: float) -> slice:
    first, last = first_deg - ERA5_MARGIN_DEG, last_deg + ERA5_MARGIN_DEG
    return slice(int(first // ERA5_STEP_DEG), int(last // ERA5_STEP_DEG) + 2)


def _read_era5(
    files: s3fs.S3FileSystem, variable: str, times_unix_s: list[int], rows: slice, columns: slice
) -> FloatArray:
    """Return time, row, column."""
    hours_of_file: dict[str, list[int]] = {}
    for time_s in times_unix_s:
        year = datetime.fromtimestamp(time_s, UTC).year
        if year <= LAST_WHOLE_YEAR:
            name = f"year_{year}"
            hour = (time_s - int(datetime(year, 1, 1, tzinfo=UTC).timestamp())) // HOUR_S
        else:
            piece, hour = divmod(time_s // HOUR_S, HOURS_PER_PIECE)
            name = f"chunk_{piece}"
        hours_of_file.setdefault(name, []).append(hour)
    parts = []
    for name, hours in hours_of_file.items():
        reader = OmFileReader.from_fsspec(files, f"{ERA5}/{variable}/{name}.om")
        values = reader[rows, columns, hours[0] : hours[-1] + 1]
        parts.append(np.moveaxis(np.asarray(values, dtype=float), 2, 0))
    return np.concatenate(parts)


def file_box(file: WindFile) -> tuple[float, float, float, float]:
    """Return the south, west, north and east edge of the largest box inside the wind file."""
    nodes = node_places(file.grid, file.crop)
    shape = (file.crop.rows, file.crop.columns)
    lat, lon = nodes.lat_deg.reshape(shape), nodes.lon_deg.reshape(shape)
    if lat[0, 0] > lat[-1, 0]:
        lat = lat[::-1]
    return (
        float(lat[0].max()),
        float(lon[:, 0].max()),
        float(lat[-1].min()),
        float(lon[:, -1].min()),
    )


def _write() -> None:
    for path in race_files():
        target = path.with_suffix(".waves")
        file = read_wind_file(path)
        content = encode_wave_file(_forecast(path.stem, file))
        target.write_bytes(content)
        print(f"{target.name}: {len(content) / 1e6:.1f} MB", flush=True)


def _forecast(race: str, file: WindFile) -> WaveForecast:
    south, west, north, east = file_box(file)
    step_nm = FINE_STEP_NM if north - south <= LARGEST_FINE_HEIGHT_DEG else COARSE_STEP_NM
    lat_step = step_nm / 60
    lon_step = lat_step / np.cos(np.radians((south + north) / 2))
    lat, lon = np.arange(south, north, lat_step), np.arange(west, east, lon_step)
    lat_grid, lon_grid = (part.ravel() for part in np.meshgrid(lat, lon, indexing="ij"))
    water = make_water_map(lat_grid, lon_grid)
    is_water = water.at(lat_grid, lon_grid)
    region = np.array([region_of(*place) for place in zip(lat_grid, lon_grid, strict=True)])
    waves = np.full((4, len(file.times_unix_s), len(lat_grid)), np.nan)
    kinds: dict[str, Callable[[Places], FloatArray]] = {
        "ERA5": lambda places: era5_waves(race, places),
        "wind": lambda places: waves_from_wind(file, places, water),
    }
    used = []
    for kind, make in kinds.items():
        here = is_water & np.isin(region, [name for name in REGIONS if KIND_OF_WAVES[name] == kind])
        if here.any():
            waves[:, :, here] = make(Places(lat_grid[here], lon_grid[here]))
            used.append(kind)
    height, period, to_east, to_north = waves.reshape(4, -1, len(lat), len(lon))
    return WaveForecast(
        model=" and ".join(MODEL_NAMES[kind] for kind in used),
        source=ERA5_URL if "ERA5" in used else file.header["source"],
        run_time_unix_s=file.times_unix_s[0],
        model_last_time_unix_s=file.times_unix_s[-1],
        valid_times_unix_s=file.times_unix_s,
        grid=LatLonGrid(
            first_lat_deg=float(lat[0]),
            lat_step_deg=float(lat_step),
            first_lon_deg=float(lon[0]),
            lon_step_deg=float(lon_step),
            model_rows=len(lat),
            model_columns=len(lon),
            wraps=False,
        ),
        crop=Crop(0, 0, len(lat), len(lon)),
        height_m=height,
        period_s=period,
        east_m=to_east,
        north_m=to_north,
    )


def era5_waves(race: str, places: Places) -> FloatArray:
    """Return (height, peak period, arrow east, arrow north), time, place.

    Only the points on water count, as in the engine. Where all four are on land, the nearest
    one on water counts.
    """
    with np.load(ERA5_FILES / f"{race}.npz") as saved:
        lat, lon = saved["lat"], saved["lon"]
        height, from_rad = saved["height"], np.radians(saved["from_deg"])
        period = saved["energy_period"] / ENERGY_PERIOD_SHARE
    fields = np.stack([height, period, -height * np.sin(from_rad), -height * np.cos(from_rad)])
    row_position = (places.lat_deg - lat[0]) / ERA5_STEP_DEG
    column_position = (places.lon_deg - lon[0]) / ERA5_STEP_DEG
    row = np.clip(np.floor(row_position).astype(int), 0, len(lat) - 2)
    column = np.clip(np.floor(column_position).astype(int), 0, len(lon) - 2)
    sums, total = np.zeros((4, height.shape[0], len(row))), np.zeros((height.shape[0], len(row)))
    for down, right in ((0, 0), (0, 1), (1, 0), (1, 1)):
        share = np.abs(1 - down - (row_position - row)) * np.abs(
            1 - right - (column_position - column)
        )
        values = fields[:, :, row + down, column + right]
        is_known = ~np.isnan(values).any(axis=0)
        sums += np.where(is_known, values, 0) * share
        total += is_known * share
    waves: FloatArray = np.where(total > 0, sums / np.where(total > 0, total, 1), np.nan)
    is_dry = (total == 0).any(axis=0)
    waves[:, :, is_dry] = _nearest_era5(fields, lat, lon, places, is_dry)
    return waves


def _nearest_era5(
    fields: FloatArray, lat: FloatArray, lon: FloatArray, places: Places, chosen: BoolArray
) -> FloatArray:
    wet_row, wet_column = np.nonzero(~np.isnan(fields).any(axis=(0, 1)))
    wet = Places(lat[wet_row], lon[wet_column])
    here = Places(places.lat_deg[chosen], places.lon_deg[chosen])
    nearest = distances_nm(here, wet).argmin(axis=1)
    found: FloatArray = fields[:, :, wet_row[nearest], wet_column[nearest]]
    return found


def waves_from_wind(file: WindFile, places: Places, water: WaterMap) -> FloatArray:
    """Return (height, peak period, arrow east, arrow north), time, place."""
    east, north = model_wind_at(file, places).swapaxes(1, 2)
    fetches = fetches_m(water, places.lat_deg, places.lon_deg)
    return np.stack(local_waves(east, north, fetches))


def region_of(lat_deg: float, lon_deg: float) -> str:
    for name, (south, west, north, east) in REGIONS.items():
        if south <= lat_deg <= north and west <= lon_deg <= east:
            return name
    raise ValueError(f"No region holds {lat_deg}, {lon_deg}.")


def _score() -> None:
    races = list(_buoy_waves())
    measured, era5, local = (
        np.concatenate([getattr(race, kind) for race in races])
        for kind in ("measured", "era5", "local")
    )
    region = np.concatenate([race.region for race in races])
    buoy = np.concatenate([race.buoy for race in races])
    event = np.concatenate([[event_of(race.race)] * len(race.buoy) for race in races])
    groups = [(name, region == name) for name in REGIONS]
    groups += [
        (f"{name}, 1 m and more", (region == name) & (measured[:, 0] >= 1)) for name in REGIONS
    ]
    groups += [(name, event == name) for name in np.unique(event)]
    groups += [(f"buoy {name}", buoy == name) for name in np.unique(buoy)]
    for label, chosen in groups:
        if not chosen.any():
            print(f"{label}: no buoy")
            continue
        # Both kinds are judged on the same hours.
        known = chosen & np.isfinite(era5[:, 0])
        print(
            f"{label}: {len(np.unique(buoy[chosen]))} buoys, {chosen.sum()} hours, "
            f"ERA5 has {known.sum()}, measured mean {measured[chosen, 0].mean():.2f} m"
        )
        for kind, waves in (("ERA5", era5), ("wind ", local)):
            print(f"  {kind} {_numbers(waves, measured, known)}")
        if known.sum() < chosen.sum():
            print(f"  wind  on all hours {_numbers(local, measured, chosen)}")


def _numbers(waves: FloatArray, measured: FloatArray, chosen: BoolArray) -> str:
    text = ""
    for column, name in enumerate(("height", "period")):
        use = chosen & np.isfinite(waves[:, column]) & np.isfinite(measured[:, column])
        if use.sum() < 3:
            continue
        ours, theirs = waves[use, column], measured[use, column]
        text += (
            f"{name}: bias {(ours - theirs).mean():+.2f} "
            f"rms {np.sqrt(((ours - theirs) ** 2).mean()):.2f} "
            f"corr {np.corrcoef(ours, theirs)[0, 1]:.2f} (n {use.sum()})  "
        )
    use = chosen & np.isfinite(waves[:, 2]) & np.isfinite(measured[:, 2])
    if use.any():
        turn = (waves[use, 2] - measured[use, 2] + 180) % 360 - 180
        text += f"direction: median off {np.median(np.abs(turn)):.0f} deg"
    return text


def _buoy_waves() -> Iterator[BuoyWaves]:
    """Files of one event can share a buoy hour, which counts once."""
    seen: set[tuple[str, str, int]] = set()
    for path in race_files():
        file = read_wind_file(path)
        measured = [(buoy, read_waves(buoy, file.times_unix_s)) for buoy in _buoys(file)]
        measured = [(buoy, wave) for buoy, wave in measured if not np.isnan(wave[:, 0]).all()]
        if not measured:
            continue
        places = Places(
            np.array([buoy.lat_deg for buoy, _ in measured]),
            np.array([buoy.lon_deg for buoy, _ in measured]),
        )
        water = make_water_map(places.lat_deg, places.lon_deg)
        kinds = [era5_waves(path.stem, places), waves_from_wind(file, places, water)]
        rows = []
        for number, (buoy, wave) in enumerate(measured):
            for hour, time_s in enumerate(file.times_unix_s):
                key = (file.header["model"], buoy.name, time_s)
                if np.isfinite(wave[hour, 0]) and key not in seen:
                    seen.add(key)
                    rows.append((number, hour))
        if not rows:
            continue
        number, hour = np.array(rows).T
        yield BuoyWaves(
            path.stem,
            [measured[index][0].name for index in number],
            [region_of(places.lat_deg[index], places.lon_deg[index]) for index in number],
            [file.times_unix_s[index] for index in hour],
            np.stack([wave for _, wave in measured])[number, hour],
            *(_columns(kind)[hour, number] for kind in kinds),
        )


def _columns(waves: FloatArray) -> FloatArray:
    """Return time, place, (height, peak period, direction the waves come from)."""
    height, period, east, north = waves
    return np.stack([height, period, np.degrees(np.arctan2(-east, -north)) % 360], axis=-1)


if __name__ == "__main__":
    main()
