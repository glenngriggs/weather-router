"""Cuts names, lakes and borders for our areas out of the Protomaps map of the world."""

import json
import subprocess
import tarfile
import urllib.error
import urllib.request
from datetime import UTC, datetime, timedelta
from pathlib import Path

import shapely

from weather_router_map.areas import DETAILED_AREAS
from weather_router_map.base_map import MAX_ZOOM, WORLD_NAMES_ZOOM
from weather_router_map.downloads import (
    NOTE,
    TIMEOUT_S,
    USER_AGENT,
    DownloadError,
    Note,
    checksum,
    fetch,
    write_notes,
)
from weather_router_map.sources import PMTILES_TOOL

NAMES_FOLDER = "protomaps"
BUILDS_URL = "https://build.protomaps.com"
# Protomaps keeps one build a day for a week.
DAYS_KEPT = 7
EXTRACT_TIMEOUT_S = 1800


def fetch_names(cache_folder: Path) -> tuple[Path, Path]:
    """Return the tiles of the whole world, and more detailed ones for the detailed areas."""
    folder = cache_folder / NAMES_FOLDER
    world, regions = folder / "world.pmtiles", folder / "regions.pmtiles"
    if _are_whole(folder, [world, regions]):
        return world, regions
    folder.mkdir(parents=True, exist_ok=True)
    boxes = [shapely.box(*area.degrees) for area in DETAILED_AREAS.values()]
    region_file = folder / "regions.geojson"
    region_file.write_text(json.dumps(shapely.geometry.mapping(shapely.union_all(boxes))))
    build_url = _newest_build()
    tool = _unpack_tool(cache_folder)
    _extract(tool, build_url, world, f"--maxzoom={WORLD_NAMES_ZOOM}")
    _extract(tool, build_url, regions, f"--maxzoom={MAX_ZOOM}", f"--region={region_file}")
    # Only a part of the build is downloaded, so the checksums are those of our two parts.
    notes: list[Note] = [
        {
            "name": f"protomaps-{part.stem}",
            "url": build_url,
            "downloaded": f"{datetime.now(UTC):%Y-%m-%d}",
            "sha256": checksum(part),
        }
        for part in (world, regions)
    ]
    write_notes(notes, folder)
    return world, regions


def names_notes(cache_folder: Path) -> list[Note]:
    notes: list[Note] = json.loads((cache_folder / NAMES_FOLDER / NOTE).read_text())
    return notes


def _are_whole(folder: Path, parts: list[Path]) -> bool:
    if not all(file.exists() for file in (*parts, folder / NOTE)):
        return False
    noted = [note["sha256"] for note in names_notes(folder.parent)]
    return noted == [checksum(part) for part in parts]


def _extract(tool: Path, build_url: str, out: Path, *options: str) -> None:
    unfinished = out.with_suffix(".part")
    command: list[str | Path] = [tool, "extract", build_url, unfinished, *options]
    subprocess.run(command, check=True, timeout=EXTRACT_TIMEOUT_S)
    unfinished.rename(out)


def _newest_build() -> str:
    today = datetime.now(UTC).date()
    for days_ago in range(DAYS_KEPT):
        url = f"{BUILDS_URL}/{today - timedelta(days=days_ago):%Y%m%d}.pmtiles"
        request = urllib.request.Request(url, method="HEAD", headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT_S):
                return url
        except urllib.error.HTTPError:
            continue
    raise DownloadError(f"{BUILDS_URL} has no map from the last {DAYS_KEPT} days.")


def _unpack_tool(cache_folder: Path) -> Path:
    archive = fetch(PMTILES_TOOL, cache_folder)
    with tarfile.open(archive) as files:
        files.extract("pmtiles", archive.parent, filter="data")
    return archive.parent / "pmtiles"
