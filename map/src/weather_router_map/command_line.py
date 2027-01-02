"""The weather-router-map command."""

import argparse
import shutil
import sys
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from weather_router_map import licenses
from weather_router_map.banks import GEBCO, write_banks_files
from weather_router_map.base_map import write_area_tiles, write_base_map
from weather_router_map.charts import LEVELS_M
from weather_router_map.check import check_coast
from weather_router_map.check_shallow import check_shallow_files
from weather_router_map.downloads import DownloadError, fetch, source_notes, write_notes
from weather_router_map.finish import empty_folder, finish_last_install, install
from weather_router_map.glyphs import write_glyphs
from weather_router_map.inland_water import join_extracts
from weather_router_map.land import shores_of_the_world, write_land_files
from weather_router_map.obstacles import fetch_obstacles
from weather_router_map.protomaps import fetch_names, names_notes
from weather_router_map.shallow import COVERAGE_FILE, write_shallow_files
from weather_router_map.sources import (
    B612_BOLD,
    B612_LICENSE,
    B612_REGULAR,
    FULL_LAND,
    NOAA_CATALOG,
    NOAA_CHARTS,
    OSM_EXTRACTS,
)
from weather_router_map.with_land import write_with_land

REPO = Path(__file__).parents[3]
# The site is built with everything in this folder, and so is the release.
MAP_FOLDER = REPO / "web" / "public" / "map"
# Without the land, as the charts have it.
SHALLOW_FOLDER = REPO / "map" / "output"
CACHE_FOLDER = Path.home() / ".cache" / "weather-router-map"
# The page shows this text before it loads anything made from the charts.
AGREEMENT = REPO / "web" / "src" / "page" / "nauticalChartAgreement.txt"
AGREEMENT_FILE = "AGREEMENT.txt"
LICENSE_FILE = "LICENSE.txt"
NOTES_FILE = "source.json"
# In the map folder, but made by a command of their own.
DEPTH_FOLDERS = ("noaa-charts", "banks")


def main() -> None:
    arguments = _parse_arguments()
    finish_last_install(arguments.out)
    try:
        if arguments.command == "build":
            _build(arguments.cache, arguments.out)
        elif arguments.command == "shallow":
            _build_shallow_files(arguments.cache, arguments.out)
        elif arguments.command == "depths":
            _install_depths(arguments.shallow, arguments.out)
        else:
            failures = check_coast(arguments.out / "land")
            if failures:
                sys.exit(f"{len(failures)} checks failed.")
    except DownloadError as error:
        sys.exit(f"Could not build the map. {error}")


def _build(cache: Path, out: Path) -> None:
    work = cache / "work"
    new = empty_folder(work / "new")

    _say("Breakwaters, lighthouses, rocks and platforms")
    obstacle_sources, obstacle_files = fetch_obstacles(cache)
    _say("Rivers, lakes and lagoons")
    water_file = join_extracts([fetch(source, cache) for source in OSM_EXTRACTS], work)
    _say("Coastline")
    shores = shores_of_the_world(fetch(FULL_LAND, cache), water_file, obstacle_files, work)
    write_land_files(shores, new / "land")
    land_notes = source_notes((FULL_LAND, *OSM_EXTRACTS, *obstacle_sources), cache)
    write_notes(land_notes, new / "land")
    (new / "land" / LICENSE_FILE).write_text(licenses.LAND)
    _say("Checks")
    failures = check_coast(new / "land")
    if not failures:
        _say("Base map")
        world_names, region_names = fetch_names(cache)
        write_base_map(shores, world_names, region_names, work, new / "base.pmtiles")
        _say("Font")
        fonts = {"B612 Regular": fetch(B612_REGULAR, cache), "B612 Bold": fetch(B612_BOLD, cache)}
        write_glyphs(fonts, fetch(B612_LICENSE, cache), work, new / "glyphs")
        font_notes = source_notes((B612_REGULAR, B612_BOLD, B612_LICENSE), cache)
        write_notes([*land_notes, *names_notes(cache), *font_notes], new)
        (new / LICENSE_FILE).write_text(licenses.BASE_MAP)
    install(new, out, len(failures), outdated=DEPTH_FOLDERS)
    print("Now run `weather-router-map depths`, because the shallow water holds the land too.")


def _build_shallow_files(cache: Path, out: Path) -> None:
    """These do not need the land files. The ones from NOAA charts have a folder of their own."""
    work = cache / "work"
    new = empty_folder(work / "new-shallow")
    banks, from_charts = new / "banks", new / "noaa-charts"

    _say("Banks from GEBCO")
    write_banks_files(fetch(GEBCO, cache), banks)
    write_notes(source_notes([GEBCO], cache), banks)
    (banks / LICENSE_FILE).write_text(licenses.BANKS)
    _say("Shallow water from NOAA charts")
    charts, catalog = fetch(NOAA_CHARTS, cache), fetch(NOAA_CATALOG, cache)
    write_shallow_files(charts, catalog, work, from_charts)
    write_notes(source_notes([NOAA_CHARTS, NOAA_CATALOG], cache), from_charts)
    _say("Checks against the charts")
    install(new, out, check_shallow_files(charts, catalog, from_charts))


def _install_depths(shallow: Path, out: Path) -> None:
    """Put what the site needs next to the land: the shallow water with the land in it."""
    charts = shallow / "noaa-charts"
    new = empty_folder(shallow / ".new-depths")
    for level in LEVELS_M:
        _say(level)
        to_draw = write_with_land(charts / level, out / "land", new / level)
        with TemporaryDirectory(dir=shallow) as work_folder:
            shutil.move(write_area_tiles(to_draw, Path(work_folder)), new / f"{level}.pmtiles")
    for name in (COVERAGE_FILE, NOTES_FILE):
        shutil.copy(charts / name, new)
    (new / LICENSE_FILE).write_text(licenses.NOAA_CHARTS)
    shutil.copy(AGREEMENT, new / AGREEMENT_FILE)
    install(new, out / charts.name, 0)
    shutil.copytree(shallow / "banks", out / "banks", dirs_exist_ok=True)


def _say(step: str) -> None:
    print(f"{datetime.now(UTC):%H:%M:%S} {step}", flush=True)


def _parse_arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="weather-router-map")
    commands = parser.add_subparsers(dest="command", required=True)
    build = commands.add_parser("build", help="download the sources, build every file, check it")
    shallow = commands.add_parser("shallow", help="build the files of shallow water")
    depths = commands.add_parser("depths", help="put the shallow water, with the land, in the site")
    depths.add_argument(
        "--shallow", type=Path, default=SHALLOW_FOLDER, help="what the shallow command made"
    )
    for command in (build, shallow):
        command.add_argument(
            "--cache", type=Path, default=CACHE_FOLDER, help="where downloads are kept"
        )
    check = commands.add_parser("check", help="test the finished coastline on real places")
    folders = (
        (build, MAP_FOLDER),
        (shallow, SHALLOW_FOLDER),
        (depths, MAP_FOLDER),
        (check, MAP_FOLDER),
    )
    for command, out in folders:
        command.add_argument("--out", type=Path, default=out, help="the finished files")
    return parser.parse_args()
