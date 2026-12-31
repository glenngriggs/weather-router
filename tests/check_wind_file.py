"""Checks a wind file against the original model files, decoded with ecCodes.

uv run --project weather python tests/check_wind_file.py WIND_FILE SOUTH WEST NORTH EAST

It picks 100 random grid points of the original files inside the box, asks the engine
for the wind there and compares. It shares no code with the package that writes wind
files, and its formulas for true north are not the ones the engine uses, so that a
mistake cannot hide in both.
"""

import gzip
import json
import math
import random
import statistics
import struct
import subprocess
import sys
import urllib.request
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import eccodes
import numpy as np

REPO = Path(__file__).resolve().parent.parent
KN_PER_MS = 3600 / 1852
POINTS = 100
MOST_TIMES = 5
# Direction means little in very light wind, where rounding alone can turn it.
MIN_SPEED_FOR_DIRECTION_KN = 4.0


@dataclass(frozen=True)
class Limits:
    """The largest difference allowed at the middle point and at the worst one."""

    speed_kn: tuple[float, float]
    direction_deg: tuple[float, float]


# The files we write ourselves round to 0.01 m/s.
EXACT = Limits(speed_kn=(0.01, 0.03), direction_deg=(0.1, 0.3))
# Open-Meteo keeps u and v in steps of 0.1 m/s. Both can be off by half a step, together
# 0.14 kn, and that turns the lightest wind we compare, 4 kn, by up to 2.0 degrees.
ROUNDED = Limits(speed_kn=(0.1, 0.15), direction_deg=(0.6, 2.0))
# ECMWF gives its 9 km grid away only after moving it to a 0.1 degree grid.
OTHER_GRID = Limits(speed_kn=(0.3, 4.0), direction_deg=(2.0, 30.0))


@dataclass(frozen=True)
class Original:
    url: str
    index_suffix: str
    hours_apart: int
    # The true direction of up on the model's own map, or none if that is true north.
    turn: str = "none"
    has_gust: bool = True


NOAA_RRFS = (
    "https://noaa-rrfs-ops-pds.s3.amazonaws.com/rrfs.{run:%Y%m%d}/{run:%H}/rrfs.t{run:%H}z.2dfld."
)
ECMWF = "https://storage.googleapis.com/ecmwf-open-data/{run:%Y%m%d}/{run:%H}z/"
ORIGINALS = {
    "HRRR": Original(
        "https://noaa-hrrr-bdp-pds.s3.amazonaws.com/hrrr.{run:%Y%m%d}/conus/"
        "hrrr.t{run:%H}z.wrfsfcf{hour:02d}.grib2",
        ".idx",
        1,
        turn="lambert",
    ),
    "RRFS": Original(NOAA_RRFS + "3km.f{hour:03d}.conus.grib2", ".idx", 1, turn="lambert"),
    "RRFS 13 km": Original(NOAA_RRFS + "13km.f{hour:03d}.na.grib2", ".idx", 1, turn="rotated_pole"),
    "GFS": Original(
        "https://noaa-gfs-bdp-pds.s3.amazonaws.com/gfs.{run:%Y%m%d}/{run:%H}/atmos/"
        "gfs.t{run:%H}z.sfluxgrbf{hour:03d}.grib2",
        ".idx",
        1,
        has_gust=False,
    ),
    "ECMWF": Original(
        ECMWF + "ifs/0p1/oper/{run:%Y%m%d%H}0000-{hour}h-oper-fc-sfc.grib2", ".index", 3
    ),
    "ECMWF 0.25": Original(
        ECMWF + "ifs/0p25/oper/{run:%Y%m%d%H}0000-{hour}h-oper-fc.grib2", ".index", 3
    ),
    "AIFS": Original(
        ECMWF + "aifs-single/0p25/oper/{run:%Y%m%d%H}0000-{hour}h-oper-fc.grib2",
        ".index",
        6,
        has_gust=False,
    ),
}


@dataclass(frozen=True)
class Truth:
    lat_deg: float
    lon_deg: float
    time_unix_s: int
    speed_kn: float
    from_deg: float
    gust_kn: float


def main() -> None:
    wind_file = Path(sys.argv[1]).resolve()
    south, west, north, east = map(float, sys.argv[2:])
    header = read_header(wind_file)
    truths = read_truths(header, (south, west, north, east))
    samples = engine_samples(wind_file, truths)

    speed, direction, gust = [], [], []
    for truth, sample in zip(truths, samples, strict=True):
        if sample == "":
            sys.exit(f"{wind_file.name}: no wind at {truth}")
        speed_kn, from_deg, gust_kn = sample.split(",")
        speed.append(abs(float(speed_kn) - truth.speed_kn))
        if truth.speed_kn >= MIN_SPEED_FOR_DIRECTION_KN:
            direction.append(abs((float(from_deg) - truth.from_deg + 180) % 360 - 180))
        if gust_kn and not math.isnan(truth.gust_kn):
            gust.append(abs(float(gust_kn) - truth.gust_kn))

    limits = limits_for(header)
    good = report(f"{wind_file.name} speed kn", speed, limits.speed_kn)
    good &= report(f"{wind_file.name} direction deg", direction, limits.direction_deg)
    if gust:
        good &= report(f"{wind_file.name} gust kn", gust, limits.speed_kn)
    if not good:
        sys.exit("The wind file does not match the original.")


def read_header(wind_file: Path) -> dict:
    content = gzip.decompress(wind_file.read_bytes()[5:])
    (length,) = struct.unpack("<I", content[:4])
    return json.loads(content[4 : 4 + length])


def limits_for(header: dict) -> Limits:
    if "openmeteo" not in header["source"]:
        return EXACT
    return OTHER_GRID if header["grid"]["kind"] == "reduced_gaussian" else ROUNDED


def read_truths(header: dict, box: tuple[float, float, float, float]) -> list[Truth]:
    name = "ECMWF 0.25" if "0p25/oper" in header["source"] else header["model"]
    original = ORIGINALS[name]
    run = datetime.fromtimestamp(header["run_time_unix_s"], UTC)
    hours = [(time - header["run_time_unix_s"]) // 3600 for time in header["valid_times_unix_s"]]
    picker = random.Random(1)
    # Hour 0 is left out because gusts cover the time before it.
    shared_hours = [hour for hour in hours if hour > 0 and hour % original.hours_apart == 0]
    chosen_hours = picker.sample(shared_hours, min(MOST_TIMES, len(shared_hours)))
    points_per_hour = math.ceil(POINTS / len(chosen_hours))
    truths = []
    for hour in sorted(chosen_hours):
        truths += read_hour(original, run, hour, box, picker, points_per_hour)
    return truths


def read_hour(
    original: Original,
    run: datetime,
    hour: int,
    box: tuple[float, float, float, float],
    picker: random.Random,
    points_wanted: int,
) -> list[Truth]:
    url = original.url.format(run=run, hour=hour)
    index_url = url.removesuffix(".grib2") if original.index_suffix == ".index" else url
    index = download(index_url + original.index_suffix).decode().splitlines()
    find = find_in_ecmwf_index if original.index_suffix == ".index" else find_in_noaa_index
    lat, lon, u = decode(download(url, find(index, "u")))
    _, _, v = decode(download(url, find(index, "v")))
    gust = decode(download(url, find(index, "gust")))[2] if original.has_gust else u * math.nan

    south, west, north, east = box
    inside = (lat >= south) & (lat <= north) & ((lon - west) % 360 <= (east - west) % 360)
    points = picker.sample(np.flatnonzero(inside & ~np.isnan(u)).tolist(), points_wanted)
    truths = []
    for point in points:
        grid_from_deg = math.degrees(math.atan2(-u[point], -v[point]))
        turn_deg = up_direction_deg(original.turn, float(lat[point]), float(lon[point]))
        truths.append(
            Truth(
                lat_deg=float(lat[point]),
                lon_deg=float(lon[point]),
                time_unix_s=int(run.timestamp()) + hour * 3600,
                speed_kn=math.hypot(u[point], v[point]) * KN_PER_MS,
                from_deg=(grid_from_deg + turn_deg) % 360,
                gust_kn=float(gust[point]) * KN_PER_MS,
            )
        )
    return truths


def find_in_noaa_index(index: list[str], name: str) -> tuple[int, int]:
    field = {"u": ":UGRD:10 m above ", "v": ":VGRD:10 m above ", "gust": ":GUST:surface:"}[name]
    line = next(number for number, text in enumerate(index) if field in text)
    first, after = (int(text.split(":")[1]) for text in index[line : line + 2])
    return first, after - 1


def find_in_ecmwf_index(index: list[str], name: str) -> tuple[int, int]:
    fields = {"u": ["10u"], "v": ["10v"], "gust": ["10fg", "10fg3"]}[name]
    record = next(record for record in map(json.loads, index) if record["param"] in fields)
    return record["_offset"], record["_offset"] + record["_length"] - 1


def download(url: str, byte_range: tuple[int, int] | None = None) -> bytes:
    headers = {"User-Agent": "weather-router/0.1"}
    if byte_range:
        headers["Range"] = "bytes={}-{}".format(*byte_range)
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as answer:
        return answer.read()


def decode(message: bytes) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    handle = eccodes.codes_new_from_message(message)
    try:
        missing = eccodes.codes_get_double(handle, "missingValue")
        values = eccodes.codes_get_values(handle)
        lat = eccodes.codes_get_double_array(handle, "latitudes")
        lon = eccodes.codes_get_double_array(handle, "longitudes")
    finally:
        eccodes.codes_release(handle)
    return lat, lon, np.where(values == missing, np.nan, values)


def up_direction_deg(turn: str, lat_deg: float, lon_deg: float) -> float:
    """The true direction in which up points on the model's own map."""
    if turn == "lambert":
        from_center_deg = (lon_deg + 97.5 + 180) % 360 - 180
        return math.sin(math.radians(38.5)) * from_center_deg
    if turn == "rotated_pole":
        # The bearing to the grid's north pole, which is at 35 N, 67 E.
        lat, pole_lat, turn_rad = (math.radians(x) for x in (lat_deg, 35.0, 67.0 - lon_deg))
        east = math.sin(turn_rad) * math.cos(pole_lat)
        north = math.cos(lat) * math.sin(pole_lat)
        north -= math.sin(lat) * math.cos(pole_lat) * math.cos(turn_rad)
        return math.degrees(math.atan2(east, north))
    return 0.0


def engine_samples(wind_file: Path, truths: list[Truth]) -> list[str]:
    places = "\n".join(f"{t.lat_deg},{t.lon_deg},{t.time_unix_s}" for t in truths)
    command = ["cargo", "run", "-q", "--release", "-p", "weather-router", "--", "sample-wind"]
    result = subprocess.run(
        [*command, str(wind_file)], input=places, capture_output=True, text=True, cwd=REPO
    )
    if result.returncode != 0:
        sys.exit(result.stderr)
    return result.stdout.splitlines()


def report(name: str, errors: list[float], limits: tuple[float, float]) -> bool:
    middle, worst = statistics.median(errors), max(errors)
    good = middle <= limits[0] and worst <= limits[1]
    verdict = "ok" if good else f"FAILED, limits are {limits}"
    print(f"{name}: middle {middle:.3f}, worst {worst:.3f}, {len(errors)} points, {verdict}")
    return good


if __name__ == "__main__":
    main()
