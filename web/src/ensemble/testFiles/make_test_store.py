# /// script
# requires-python = ">=3.12"
# dependencies = ["icechunk==2.6.1", "numpy==2.6.0", "zarr==3.5.0"]
# ///
"""Writes store.json, a small ensemble store for ensembleWind.test.ts.

Run it with: uv run make_test_store.py
It has the same layout as the store of dynamical.org: runs of 3 days, 4 hours and 3 members on a
grid of 13 x 24 points, in tiles of 4 x 4 and files of 8 x 8 points. The value at each point tells
its place: 35 * run + 11 * hour number + 3.5 * member + row / 4 + column / 100. Going north it is
the opposite, and a gust is 5 more.

The store is saved after each change, as another version of its repo file. All other files are
shared, because Icechunk never changes them.
"""

import base64
import json
import tempfile
from pathlib import Path

import icechunk
import numpy as np
import zarr
from zarr.codecs import BloscCodec

FIRST_RUN_UNIX_S = 1798502400  # 2026-12-29 00:00 UTC
SECONDS_PER_DAY = 86400
LEAD_TIMES_S = [0, 10800, 21600, 129600]
# Coordinates go inside the manifests and wind goes into files of its own, as in the real store.
MOST_INLINE_BYTES = 128
MEMBERS, ROWS, COLUMNS, STEP_DEG = 3, 13, 24, 15
WIND = {"wind_u_10m": (1, 0), "wind_v_10m": (-1, 0), "wind_gust_10m": (1, 5)}
DIMENSIONS = ["init_time", "lead_time", "ensemble_member", "latitude", "longitude"]


def blosc(typesize: int) -> BloscCodec:
    return BloscCodec(typesize=typesize, cname="zstd", clevel=3, shuffle="shuffle")


def values_of(name: str, run: int) -> np.ndarray:
    hour, member, row, column = np.meshgrid(
        *(np.arange(size) for size in (len(LEAD_TIMES_S), MEMBERS, ROWS, COLUMNS)), indexing="ij"
    )
    sign, extra = WIND[name]
    values = sign * (35 * run + 11 * hour + 3.5 * member + row / 4 + column / 100) + extra
    if name == "wind_gust_10m":
        values[0] = np.nan
    return values.astype(np.float32)


def add_coordinate(
    group: zarr.Group, name: str, values: np.ndarray, chunk: int, units: str
) -> None:
    array = group.create_array(
        name,
        shape=values.shape,
        dtype=values.dtype,
        chunks=(chunk,),
        compressors=blosc(values.dtype.itemsize),
        dimension_names=[name],
        attributes={"units": units},
    )
    array[:] = values


def add_wind(group: zarr.Group, name: str, runs: int) -> None:
    hours = len(LEAD_TIMES_S)
    group.create_array(
        name,
        shape=(runs, hours, MEMBERS, ROWS, COLUMNS),
        dtype="float32",
        chunks=(1, hours, MEMBERS, 4, 4),
        shards=(1, hours, MEMBERS, 8, 8),
        compressors=blosc(4),
        fill_value=np.nan,
        dimension_names=DIMENSIONS,
        attributes={"units": "m s-1"},
    )
    for run in range(runs):
        group[name][run] = values_of(name, run)


def make_store(folder: Path) -> dict[str, str]:
    config = icechunk.RepositoryConfig(inline_chunk_threshold_bytes=MOST_INLINE_BYTES)
    repo = icechunk.Repository.create(icechunk.local_filesystem_storage(str(folder)), config)
    files: dict[str, str] = {}

    def save(session: icechunk.Session, version: str) -> None:
        session.commit(version)
        files[version] = encode(folder / "repo")

    session = repo.writable_session("main")
    group = zarr.create_group(session.store)
    runs = np.array([FIRST_RUN_UNIX_S, FIRST_RUN_UNIX_S + SECONDS_PER_DAY], dtype=np.int64)
    add_coordinate(group, "init_time", runs, 100, "seconds since 1970-01-01")
    leads = np.array(LEAD_TIMES_S, dtype=np.float64)
    add_coordinate(group, "lead_time", leads, len(leads), "seconds")
    add_coordinate(group, "ensemble_member", np.arange(MEMBERS, dtype=np.int16), MEMBERS, "1")
    lats = 90.0 - STEP_DEG * np.arange(ROWS)
    add_coordinate(group, "latitude", lats, ROWS, "degree_north")
    lons = -180.0 + STEP_DEG * np.arange(COLUMNS)
    add_coordinate(group, "longitude", lons, COLUMNS, "degree_east")
    for name in WIND:
        add_wind(group, name, len(runs))
    save(session, "two_whole_runs")

    # A third run is being added. Its times come first, then one kind of wind after the other.
    session = repo.writable_session("main")
    group = zarr.open_group(session.store)
    group["init_time"].append(np.array([FIRST_RUN_UNIX_S + 2 * SECONDS_PER_DAY], dtype=np.int64))
    for name in WIND:
        group[name].resize((3, *group[name].shape[1:]))
    group["wind_u_10m"][2] = values_of("wind_u_10m", 2)
    group["wind_gust_10m"][2] = values_of("wind_gust_10m", 2)
    save(session, "third_run_without_v")

    # Zarr does not store a tile that has no values at all.
    for version, hole in (
        ("third_run_without_a_tile", np.s_[:, :, 4:8, 4:8]),
        ("third_run_with_a_hole", np.s_[2, 1, 5, 5]),
    ):
        session = repo.writable_session("main")
        v = values_of("wind_v_10m", 2)
        v[hole] = np.nan
        zarr.open_group(session.store)["wind_v_10m"][2] = v
        save(session, version)

    session = repo.writable_session("main")
    zarr.open_group(session.store)["wind_gust_10m"][:] = np.nan
    save(session, "no_gusts")

    session = repo.writable_session("main")
    zarr.open_group(session.store)["wind_v_10m"].attrs["units"] = "kn"
    save(session, "v_in_knots")

    for kind in ("snapshots", "manifests", "chunks"):
        files |= {f"{kind}/{path.name}": encode(path) for path in sorted((folder / kind).iterdir())}
    return files


def encode(path: Path) -> str:
    return base64.b64encode(path.read_bytes()).decode()


with tempfile.TemporaryDirectory() as temporary:
    store = make_store(Path(temporary))
target = Path(__file__).parent / "store.json"
target.write_text(json.dumps(store, indent=2) + "\n")
print(len(store), "files,", target.stat().st_size, "bytes")
