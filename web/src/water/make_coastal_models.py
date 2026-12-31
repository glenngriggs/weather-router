# /// script
# requires-python = ">=3.12"
# dependencies = ["aiohttp==3.14.5", "fsspec==2026.9.0", "h5py==3.16.0", "numpy==2.6.0"]
# ///
"""Writes coastalModels.json: where the surface current sits in NOAA's coastal model files.

Run it again when the site says that NOAA changed the layout of its files:
uv run make_coastal_models.py && npx prettier --write coastalModels.json

The files are HDF5, but nothing in them is compressed, and all files of one model have the
same layout. So the browser needs a few byte positions instead of an HDF5 library.
"""

import json
import re
import urllib.parse
import urllib.request
from datetime import UTC, datetime, timedelta
from pathlib import Path

import fsspec
import h5py
import numpy as np

BUCKET = "https://noaa-nos-ofs-pds.s3.amazonaws.com/"
READ_BLOCK_BYTES = 65536

# Folder in the bucket, name on the screen, hours of the day when a run starts.
EVERY_6_HOURS = [0, 6, 12, 18]
EVERY_6_HOURS_FROM_3 = [3, 9, 15, 21]
BAYS_AND_COASTS = [
    ("cbofs", "NOAA Chesapeake Bay", EVERY_6_HOURS),
    ("dbofs", "NOAA Delaware Bay", EVERY_6_HOURS),
    ("tbofs", "NOAA Tampa Bay", EVERY_6_HOURS),
    ("gomofs", "NOAA Gulf of Maine", EVERY_6_HOURS),
    ("ngofs2", "NOAA northern Gulf", EVERY_6_HOURS_FROM_3),
    ("sfbofs", "NOAA San Francisco Bay", EVERY_6_HOURS_FROM_3),
    ("sscofs", "NOAA Salish Sea", EVERY_6_HOURS_FROM_3),
    ("wcofs", "NOAA West Coast", [3]),
    ("ciofs", "NOAA Cook Inlet", EVERY_6_HOURS),
]
LAKES = [
    ("leofs", "NOAA Lake Erie", EVERY_6_HOURS),
    ("lmhofs", "NOAA Lakes Michigan and Huron", EVERY_6_HOURS),
    ("loofs", "NOAA Lake Ontario", EVERY_6_HOURS),
    ("lsofs", "NOAA Lake Superior", EVERY_6_HOURS),
]


def list_forecast_files(folder: str, run_time: datetime) -> dict[int, tuple[str, int]]:
    """Path and size of each file of a run, by forecast hour."""
    name = f"{folder}.t{run_time:%H}z.{run_time:%Y%m%d}.regulargrid.f"
    prefix = f"{folder}/netcdf/{run_time:%Y/%m/%d}/{name}"
    query = urllib.parse.urlencode({"list-type": 2, "prefix": prefix})
    with urllib.request.urlopen(f"{BUCKET}?{query}", timeout=60) as answer:
        xml = answer.read().decode()
    files = re.findall(r"<Key>([^<]+\.f(\d+)\.nc)</Key>.*?<Size>(\d+)</Size>", xml)
    return {int(hour): (path, int(size)) for path, hour, size in files}


def surface_offsets(variable: h5py.Dataset) -> list[int]:
    """Where the surface layer of each chunk starts, row by row."""
    chunks = [variable.id.get_chunk_info(i) for i in range(variable.id.get_num_chunks())]
    surface = [chunk for chunk in chunks if chunk.chunk_offset[:2] == (0, 0)]
    return [chunk.byte_offset for chunk in sorted(surface, key=lambda chunk: chunk.chunk_offset)]


def check(name: str, file: h5py.File) -> None:
    for variable in (file["u_eastward"], file["v_northward"]):
        packed = variable.compression or variable.shuffle or variable.fletcher32
        if packed or variable.dtype != "<f4" or variable.fillvalue != -99999:
            raise ValueError(f"{name}: {variable.name} is stored in a new way")
        if variable.attrs["units"] != b"meters second-1":
            raise ValueError(f"{name}: {variable.name} is in {variable.attrs['units']}")
    if file["Depth"][0] != 0 or file["time"].dtype != "<f8":
        raise ValueError(f"{name}: the first layer is not the surface, or time changed")


def time_offset(variable: h5py.Dataset) -> int:
    return (
        variable.id.get_chunk_info(0).byte_offset if variable.chunks else variable.id.get_offset()
    )


def describe(folder: str, name: str, run_hours_utc: list[int], is_lake: bool) -> dict[str, object]:
    yesterday = datetime.now(UTC) - timedelta(days=1)
    run_time = yesterday.replace(hour=run_hours_utc[0], minute=0, second=0, microsecond=0)
    files = list_forecast_files(folder, run_time)
    hours = sorted(files)
    every_hours = hours[1] - hours[0]
    if hours != list(range(hours[0], hours[-1] + 1, every_hours)):
        raise ValueError(f"{name}: hours are missing in the run of {run_time}")
    if len({size for _, size in files.values()}) != 1:
        raise ValueError(f"{name}: not all files have the same size")

    path, file_bytes = files[hours[-1]]
    remote = fsspec.open(BUCKET + path, block_size=READ_BLOCK_BYTES, cache_type="blockcache")
    with remote as stream, h5py.File(stream) as file:
        check(name, file)
        u, v, time = file["u_eastward"], file["v_northward"], file["time"]
        rows, columns = u.shape[2:]
        chunk_rows, chunk_columns = u.chunks[2:]
        lats, lons = file["Latitude"], file["Longitude"]
        first_lat, last_lat = float(lats[0, 0]), float(lats[rows - 1, 0])
        first_lon, last_lon = float(lons[0, 0]), float(lons[0, columns - 1])
        time_units = time.attrs["units"].decode()
        time_zero = datetime.fromisoformat(time_units.removeprefix("seconds since "))
        time_zero = time_zero.replace(tzinfo=UTC)
        if time_zero + timedelta(seconds=time[0]) != run_time + timedelta(hours=hours[-1]):
            raise ValueError(f"{name}: the time in the file is not the one in its name")
        is_water = file["mask"][...].reshape(rows, columns) > 0
        positions = zip(surface_offsets(u), surface_offsets(v), strict=True)
        corners = [
            (row, column)
            for row in range(0, rows, chunk_rows)
            for column in range(0, columns, chunk_columns)
        ]
        chunks = []
        for (row, column), (u_offset, v_offset) in zip(corners, positions, strict=True):
            chunk = is_water[row : row + chunk_rows, column : column + chunk_columns]
            water_rows = np.flatnonzero(chunk.any(axis=1))
            if water_rows.size == 0:
                continue
            chunks.append(
                {
                    "firstRow": row,
                    "firstColumn": column,
                    "firstWaterRow": row + int(water_rows[0]),
                    "lastWaterRow": row + int(water_rows[-1]),
                    "uOffset": u_offset,
                    "vOffset": v_offset,
                }
            )
        return {
            "name": name,
            "folder": folder,
            "isLake": is_lake,
            "runHoursUtc": run_hours_utc,
            "firstHour": hours[0],
            "lastHour": hours[-1],
            "everyHours": every_hours,
            "fileBytes": file_bytes,
            "timeOffset": time_offset(time),
            "timeZeroUnixS": int(time_zero.timestamp()),
            "grid": {
                "kind": "lat_lon",
                "first_lat_deg": round(first_lat, 6),
                "lat_step_deg": round((last_lat - first_lat) / (rows - 1), 6),
                "first_lon_deg": round(first_lon, 6),
                "lon_step_deg": round((last_lon - first_lon) / (columns - 1), 6),
                "model_rows": rows,
                "model_columns": columns,
                "wraps": False,
            },
            "chunkColumns": chunk_columns,
            "chunks": chunks,
        }


def finest_first(model: dict[str, object]) -> float:
    return model["grid"]["lat_step_deg"]


models = [describe(*model, is_lake=False) for model in BAYS_AND_COASTS]
models += [describe(*model, is_lake=True) for model in LAKES]
output = Path(__file__).with_name("coastalModels.json")
output.write_text(json.dumps(sorted(models, key=finest_first), indent=2) + "\n")
