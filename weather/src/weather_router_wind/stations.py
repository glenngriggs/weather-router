"""Where the stations of the National Data Buoy Center (NDBC) are and how high they measure wind."""

import html
import re
from dataclasses import dataclass

from weather_router_wind import download

NDBC_URL = "https://www.ndbc.noaa.gov/data"
# NDBC also has a file, stationmetadata.xml, with other heights for its buoys. Its own wind
# at 10 m follows these lists, so the lists are right.
HEIGHT_LISTS = ("buoyht", "cmanht", "non_ndbc_heights")
HEIGHT_COLUMN = 3
NAME_COLUMN = 4
PLACE_COLUMN = 6


@dataclass(frozen=True)
class Station:
    name: str
    lat_deg: float
    lon_deg: float
    anemometer_height_m: float | None
    """Above the ground or the water under the station. Nothing if NDBC does not say."""


def read_stations() -> dict[str, Station]:
    """Return the stations by their id in capitals."""
    heights: dict[str, float] = {}
    for name in HEIGHT_LISTS:
        heights |= parse_heights(_read_text(f"{NDBC_URL}/stations/{name}.txt"))
    return parse_stations(_read_text(f"{NDBC_URL}/stations/station_table.txt"), heights)


def parse_heights(text: str) -> dict[str, float]:
    """A line reads id, height of the site, of the thermometer and of the anemometer, and more."""
    heights = {}
    for line in text.splitlines():
        columns = line.split()
        # This also skips the titles, and the stations with NA for the height.
        if len(columns) > HEIGHT_COLUMN and re.fullmatch(r"\d+(\.\d+)?", columns[HEIGHT_COLUMN]):
            heights[columns[0].upper()] = float(columns[HEIGHT_COLUMN])
    if not heights:
        raise ValueError("A list of anemometer heights from NDBC has no heights in it.")
    return heights


def parse_stations(text: str, heights: dict[str, float]) -> dict[str, Station]:
    stations = {}
    for line in text.splitlines():
        columns = line.split("|")
        if line.startswith("#") or len(columns) <= PLACE_COLUMN:
            continue
        place = re.match(r"([\d.]+) ([NS]) ([\d.]+) ([EW])", columns[PLACE_COLUMN])
        if place is None:
            continue
        station_id = columns[0].upper()
        stations[station_id] = Station(
            name=html.unescape(columns[NAME_COLUMN]).strip(),
            lat_deg=float(place[1]) * (1 if place[2] == "N" else -1),
            lon_deg=float(place[3]) * (1 if place[4] == "E" else -1),
            anemometer_height_m=heights.get(station_id),
        )
    if not stations:
        raise ValueError("The station list from NDBC has no stations in it.")
    return stations


def _read_text(url: str) -> str:
    return download.read_file(url).decode("latin-1")
