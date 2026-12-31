"""Writes places.json: the harbors, ports, marinas, towns, capes and islands that a sailor can type.

When a place is missing, look it up on geonames.org, add its number to well_known.csv and run this
again. It needs the land files in web/public/map/land, and a
folder for about 130 MB of downloads, which it uses again the next time:
python3 make_places.py DOWNLOAD_FOLDER

The names come from GeoNames (CC BY 4.0). The land files only decide which places lie on water
that the router knows, so none of their content ends up here.
"""

import csv
import gzip
import json
import sys
import unicodedata
import urllib.request
import zipfile
import zlib
from bisect import bisect
from collections import Counter, defaultdict
from collections.abc import Iterator
from dataclasses import dataclass
from io import BytesIO
from itertools import pairwise, product
from math import ceil, cos, floor, hypot, radians, sqrt
from pathlib import Path

GEONAMES = "https://download.geonames.org/export/dump/"
USER_AGENT = "weather-router/0.1"
LAND_FOLDER = Path(__file__).parents[2] / "public/map/land"

NORTH_AMERICA = ["US", "CA"]
GREATER_ANTILLES = ["CU", "JM", "HT", "DO", "PR"]
CARIBBEAN_MAINLAND = ["TT", "MX", "BZ", "GT", "HN", "NI", "CR", "PA", "CO", "VE"]
WESTERN_EUROPE = ["PT", "ES", "FR", "GB", "IE", "BE", "NL", "DE", "DK"]
NORTHERN_ANTILLES = ["VI", "VG", "AI", "MF", "SX", "BL", "BQ", "KN", "AG", "MS"]
SOUTHERN_ANTILLES = ["GP", "DM", "MQ", "LC", "VC", "BB", "GD", "AW", "CW"]
OTHER_SMALL_ISLANDS = ["BS", "TC", "KY", "BM", "PM", "CV", "FO", "GG", "JE", "IM", "GI"]
SMALL_ISLANDS = NORTHERN_ANTILLES + SOUTHERN_ANTILLES + OTHER_SMALL_ISLANDS
COUNTRIES = NORTH_AMERICA + GREATER_ANTILLES + CARIBBEAN_MAINLAND + SMALL_ISLANDS + WESTERN_EUROPE

# These countries are so large that a sailor names the state, province or nation.
COUNTRIES_BY_STATE = ["US", "CA", "GB"]
# GeoNames numbers the provinces. For states of the US it already has the letters people type.
PROVINCE_LETTERS = {
    "CA.02": "BC",
    "CA.03": "MB",
    "CA.04": "NB",
    "CA.05": "NL",
    "CA.07": "NS",
    "CA.08": "ON",
    "CA.09": "PE",
    "CA.10": "QC",
}
# Island groups far from the rest of their country: the Azores, Madeira and the Canary Islands.
FAR_ISLANDS = ["PT.23", "PT.10", "ES.53"]
# Canada's north has thousands of named capes and islands, and no passage this router is for.
CANADA_NORTH_EDGE_DEG = 56

# GeoNames has the wrong time zone for a few places in these states: Clipperton, the Canary
# Islands, Guerrero, Quintana Roo and Texas. Found by comparing all places with tz-lookup.
WRONG_ZONES = [
    ("FR.", "Europe/Paris"),
    ("ES.53", "Europe/Madrid"),
    ("MX.12", "America/Mazatlan"),
    ("MX.23", "America/Merida"),
    ("US.TX", "America/Indiana/Petersburg"),
]
# Hawaii-Aleutian time is only for the Aleutian Islands west of here, by 49 CFR 71.12. GeoNames
# also has it for Dutch Harbor and for the Pribilof Islands, which lie north of the Aleutians.
ALEUTIAN_ZONE = "America/Adak"
ALEUTIAN_EAST_EDGE_DEG = -169.5
ALEUTIAN_NORTH_EDGE_DEG = 54

# Every place gets a weight, so that well known places are kept and come first. One person who
# lives there counts as 1. The other numbers were chosen by looking at what they let through.
WEIGHT_OF_HARBOR = 3000
WEIGHT_OF_LANDMARK = 1000
WEIGHT_OF_POINT = 500
# The codes are explained at https://download.geonames.org/export/dump/featureCodes_en.txt
HARBORS = ["HBR", "PRT", "MAR"]
LANDMARKS = ["CAPE", "ISL", "ISLS", "ATOL"]
POINTS = ["PT"]
# Towns that are gone, or only parts of a larger one.
NOT_TOWNS = ["PPLH", "PPLQ", "PPLW", "PPLX", "PPLCH"]
# There are hundreds of thousands of villages where nobody knows how many people live.
WEIGHT_OF_KNOWN_POPULATION = 1000
# Every other name for a place in GeoNames is a sign that it is well known.
WEIGHT_OF_OTHER_NAME = 200
# As much as a town, so that the English Harbour that sailors mean comes first.
WEIGHT_OF_WELL_KNOWN = 10_000

# On small islands even a tiny village or cay is a stop. These keep the file under 300 kB.
LEAST_WEIGHT_ON_SMALL_ISLANDS = 650
LEAST_WEIGHT_IN_EUROPE = 3000
LEAST_WEIGHT_ELSEWHERE = 1600

# How far a place may be from water that the router knows. engine/src/nearest_water.rs looks further.
LONGEST_WAY_TO_WATER_NM = 3.5
# The same name twice this close is one place, such as a town and its harbor.
SAME_PLACE_NM = 10

NM_PER_DEGREE = 60
LAND_TILE_DEG = 5
LAND_STEPS_PER_DEGREE = 100_000
STEPS_PER_NM = LAND_STEPS_PER_DEGREE / NM_PER_DEGREE
LAND_TILE_STEPS = LAND_TILE_DEG * LAND_STEPS_PER_DEGREE
# Each tile is cut from south to north every hundredth of a degree, about half a mile.
CUT_STEPS = 1000
# A cut has to be on water for this long. That leaves out towns on creeks, ponds and most rivers.
LEAST_OPEN_WATER_NM = 0.3


def read_well_known(path: Path) -> dict[int, list[tuple[str, str]]]:
    """Names by GeoNames number, and the state if GeoNames has none.

    These are race marks, capes, reefs and channels that the weights would leave out. A name can
    differ from the one in GeoNames: "Los Angeles" lies at its port and not downtown.
    """
    known = defaultdict(list)
    with path.open(encoding="utf-8", newline="") as file:
        for row in csv.DictReader(file):
            known[int(row["geonames_id"])].append((row["name"], row["state"]))
    return known


WELL_KNOWN = read_well_known(Path(__file__).with_name("well_known.csv"))


@dataclass
class Place:
    name: str
    region: str
    lat_deg: float
    lon_deg: float
    zone: str
    """Empty if GeoNames has none or a wrong one."""
    weight: int
    is_harbor: bool
    is_town: bool
    is_well_known: bool = False


def download(name: str, folder: Path) -> Path:
    path = folder / name
    if not path.exists():
        request = urllib.request.Request(GEONAMES + name, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(request, timeout=60) as answer:
            # Raises an error if less arrives than was announced.
            content = answer.read()
        if path.suffix == ".zip" and not is_whole_zip(content):
            raise ValueError(f"{name} is damaged. Run this again to download it once more.")
        # The next run takes every file it finds, so a half written one must not get the name.
        unfinished = folder / f"{name}.part"
        unfinished.write_bytes(content)
        unfinished.rename(path)
    return path


def is_whole_zip(content: bytes) -> bool:
    try:
        with zipfile.ZipFile(BytesIO(content)) as archive:
            return archive.testzip() is None
    except (zipfile.BadZipFile, zlib.error):
        return False


def read_table(path: Path) -> Iterator[list[str]]:
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.startswith("#"):
            yield line.split("\t")


def weigh(code: str, is_town: bool, population: int, other_names: str) -> int:
    """Nothing for places that are not worth typing."""
    known_as = WEIGHT_OF_OTHER_NAME * len(other_names.split(",")) if other_names else 0
    if code in HARBORS:
        return WEIGHT_OF_HARBOR + known_as
    if code in LANDMARKS:
        return WEIGHT_OF_LANDMARK + known_as
    if code in POINTS:
        return WEIGHT_OF_POINT + known_as
    if is_town:
        return (population + WEIGHT_OF_KNOWN_POPULATION if population else 0) + known_as
    return 0


def least_weight(country: str, state: str) -> int:
    if country in SMALL_ISLANDS or state in FAR_ISLANDS:
        return LEAST_WEIGHT_ON_SMALL_ISLANDS
    return LEAST_WEIGHT_IN_EUROPE if country in WESTERN_EUROPE else LEAST_WEIGHT_ELSEWHERE


def is_region(state: str) -> bool:
    return state[:2] in COUNTRIES_BY_STATE or state in FAR_ISLANDS


def is_plainly_wrong(zone: str, state: str, lat_deg: float, lon_deg: float) -> bool:
    if zone == ALEUTIAN_ZONE:
        # Beyond the date line the longitude is east.
        is_too_far_east = ALEUTIAN_EAST_EDGE_DEG < lon_deg < 0
        return is_too_far_east or lat_deg > ALEUTIAN_NORTH_EDGE_DEG
    return (state, zone) in WRONG_ZONES


def read_places(country: str, regions: dict[str, str], folder: Path) -> Iterator[Place]:
    zone_rows = read_table(download("timeZones.txt", folder))
    zones_of_country = {row[1] for row in zone_rows if row[0] == country}
    path = download(f"{country}.zip", folder)
    with zipfile.ZipFile(path) as archive, archive.open(f"{country}.txt") as lines:
        for line in lines:
            fields = line.decode("utf-8").rstrip("\n").split("\t")
            name, other_names, kind, code = fields[1], fields[3], fields[6], fields[7]
            lat_deg, lon_deg = float(fields[4]), float(fields[5])
            state = f"{country}.{fields[10]}"
            if country == "CA" and lat_deg > CANADA_NORTH_EDGE_DEG:
                continue
            is_town = kind == "P" and code not in NOT_TOWNS
            weight = weigh(code, is_town, int(fields[14] or 0), other_names)
            region = regions.get(state if is_region(state) else country)
            zone = fields[17]
            if zone not in zones_of_country or is_plainly_wrong(zone, state, lat_deg, lon_deg):
                zone = ""
            position = (lat_deg, lon_deg, zone)
            # A few rows have no state, and could not be told apart.
            if weight >= least_weight(country, state) and region is not None:
                yield Place(name, region, *position, weight, code in HARBORS, is_town)
            for known_name, known_state in WELL_KNOWN.get(int(fields[0]), []):
                known_region = regions[known_state] if known_state else region
                if known_region is None:
                    raise ValueError(f"{known_name} needs a state in well_known.csv.")
                yield Place(
                    known_name, known_region, *position, WEIGHT_OF_WELL_KNOWN, False, False, True
                )


def read_numbers(packed: bytes) -> Iterator[int]:
    """Whole numbers of 7 bits per byte. The top bit says that more bytes follow."""
    number = shift = 0
    for byte in packed:
        number |= (byte & 0x7F) << shift
        shift += 7
        if byte < 0x80:
            yield number
            number = shift = 0


def signed(number: int) -> int:
    return -(number + 1) // 2 if number % 2 else number // 2


class OpenWater:
    """The open water of a tile, along cuts from south to north. Lengths are in land steps."""

    def __init__(self, path: Path) -> None:
        # docs/LAND_FILE.md describes the file.
        numbers = read_numbers(gzip.decompress(path.read_bytes())[len(b"WLND") + 1 :])
        south, west = (signed(next(numbers)) * LAND_STEPS_PER_DEGREE for _ in range(2))
        corner_is_land = next(numbers) == 1
        # Coasts have whole numbers, so nothing ends exactly on a half.
        self.edge = south + 0.5
        edge_crossings: list[float] = []
        cut_crossings = defaultdict(list)
        for _ in range(next(numbers)):
            points = read_line(numbers)
            for (lat, lon), (to_lat, to_lon) in pairwise(points):
                if (lat < self.edge) != (to_lat < self.edge):
                    share = (self.edge - lat) / (to_lat - lat)
                    edge_crossings.append(lon + share * (to_lon - lon))
                for cut in range(cut_after(min(lon, to_lon)), cut_after(max(lon, to_lon))):
                    share = (cut_lon(cut) - lon) / (to_lon - lon)
                    cut_crossings[cut].append(lat + share * (to_lat - lat))
        self.stretches = {}
        for cut in range(cut_after(west), cut_after(west + LAND_TILE_STEPS)):
            crossed = sum(west < lon < cut_lon(cut) for lon in edge_crossings)
            starts_on_land = corner_is_land != (crossed % 2 == 1)
            coasts = sorted(lat for lat in cut_crossings[cut] if lat > self.edge)
            ends = [self.edge, *coasts, south + LAND_TILE_STEPS]
            self.stretches[cut] = [
                (start, end)
                for start, end in list(pairwise(ends))[starts_on_land::2]
                if end - start >= LEAST_OPEN_WATER_NM * STEPS_PER_NM
            ]

    def is_near(self, place: Place) -> bool:
        lat, lon = place.lat_deg * LAND_STEPS_PER_DEGREE, place.lon_deg * LAND_STEPS_PER_DEGREE
        reach = LONGEST_WAY_TO_WATER_NM * STEPS_PER_NM
        reach_east = reach / cos(radians(place.lat_deg))
        for cut in range(cut_after(lon - reach_east), cut_after(lon + reach_east)):
            aside = (cut_lon(cut) - lon) / reach_east
            reach_north = reach * sqrt(1 - aside**2)
            stretches = self.stretches.get(cut, [])
            first = bisect(stretches, lat - reach_north, key=lambda stretch: stretch[1])
            if first < len(stretches) and stretches[first][0] < lat + reach_north:
                return True
        return False


def cut_lon(cut: int) -> float:
    return cut * CUT_STEPS + 0.5


def cut_after(lon: float) -> int:
    return ceil((lon - 0.5) / CUT_STEPS)


def read_line(numbers: Iterator[int]) -> list[tuple[int, int]]:
    lat = lon = 0
    points = []
    for _ in range(next(numbers)):
        lat += signed(next(numbers))
        lon += signed(next(numbers))
        points.append((lat, lon))
    return points


def tiles_around(place: Place) -> set[str]:
    reach = LONGEST_WAY_TO_WATER_NM / NM_PER_DEGREE
    reach_east = reach / cos(radians(place.lat_deg))
    corners = product((-reach, reach), (-reach_east, reach_east))
    return {
        f"{tile_edge(place.lat_deg + north)}_{tile_edge(place.lon_deg + east)}"
        for north, east in corners
    }


def tile_edge(degrees: float) -> int:
    return floor(degrees / LAND_TILE_DEG) * LAND_TILE_DEG


def keep_near_water(places: list[Place]) -> list[Place]:
    """Goes through the tiles one by one, because all coasts together need a lot of memory."""
    tiles_with_land = json.loads((LAND_FOLDER / "tiles.json").read_text())
    waiting = defaultdict(set)
    for number, place in enumerate(places):
        for tile in tiles_around(place):
            waiting[tile].add(number)
    near: set[int] = set()
    for tile, numbers in waiting.items():
        if tile in tiles_with_land:
            water = OpenWater(LAND_FOLDER / f"{tile}.bin")
            near |= {number for number in numbers - near if water.is_near(places[number])}
        else:
            near |= numbers
    return [places[number] for number in sorted(near)]


def check_well_known(places: list[Place]) -> None:
    found = {place.name for place in places if place.is_well_known}
    missing = {name for names in WELL_KNOWN.values() for name, _ in names} - found
    if missing:
        raise ValueError(f"Not in GeoNames, or too far from water: {', '.join(sorted(missing))}")


def plain(name: str) -> str:
    letters = unicodedata.normalize("NFD", name.casefold())
    return "".join(letter for letter in letters if letter.isalnum())


def distance_nm(a: Place, b: Place) -> float:
    east_deg = (a.lon_deg - b.lon_deg) * cos(radians(a.lat_deg))
    return hypot(a.lat_deg - b.lat_deg, east_deg) * NM_PER_DEGREE


def merge_same(places: list[Place]) -> list[Place]:
    """One place for each name: the well known one, or the harbor or town, since boats lie there."""
    kept: defaultdict[tuple[str, str], list[Place]] = defaultdict(list)
    best_first = sorted(
        places,
        key=lambda place: (not place.is_well_known, not place.is_harbor, not place.is_town),
    )
    for place in best_first:
        namesakes = kept[plain(place.name), place.region]
        same = next((p for p in namesakes if distance_nm(p, place) <= SAME_PLACE_NM), None)
        if same is None:
            namesakes.append(place)
        else:
            same.weight = max(same.weight, place.weight)
    return [place for namesakes in kept.values() for place in namesakes]


def region_letters(states: dict[str, str], countries: dict[str, str]) -> dict[str, str]:
    by_country = {name: code for code, name in countries.items()}
    # After the countries, because Georgia is also a country.
    us_states = {name: code[3:] for code, name in states.items() if code.startswith("US.")}
    provinces = {states[code]: letters for code, letters in PROVINCE_LETTERS.items()}
    return by_country | us_states | provinces


def write(
    places: list[Place], letters: dict[str, str], countries: dict[str, str], path: Path
) -> None:
    """By region, best known first. findPlaces.ts describes the file."""
    by_region = defaultdict(list)
    for place in sorted(places, key=lambda place: (place.region, -place.weight, place.name)):
        by_region[place.region].append(place)
    regions = []
    for region, members in by_region.items():
        [(usual_zone, _)] = Counter(place.zone for place in members).most_common(1)
        regions.append(
            {
                "name": region,
                "letters": letters.get(region, ""),
                "country": countries.get(region, ""),
                "zone": usual_zone,
                "places": [write_place(place, usual_zone) for place in members],
            }
        )
    path.write_text(json.dumps(regions, ensure_ascii=False, separators=(",", ":")) + "\n")


def write_place(place: Place, usual_zone: str) -> list[str | float]:
    # Three digits are about 100 meters. Every step of importance doubles the weight.
    position = [round(place.lat_deg, 3), round(place.lon_deg, 3)]
    other_zone = [] if place.zone == usual_zone else [place.zone]
    return [place.name, *position, place.weight.bit_length(), *other_zone]


def main() -> None:
    folder = Path(sys.argv[1])
    states = {row[0]: row[1] for row in read_table(download("admin1CodesASCII.txt", folder))}
    country_rows = read_table(download("countryInfo.txt", folder))
    countries = {row[0]: row[4].strip() for row in country_rows}
    regions = states | countries
    places = [place for country in COUNTRIES for place in read_places(country, regions, folder)]
    found = keep_near_water(places)
    check_well_known(found)
    countries_of_states = {
        name: countries[code[:2]] for code, name in states.items() if is_region(code)
    }
    write(
        merge_same(found),
        region_letters(states, countries),
        countries_of_states,
        Path(__file__).with_name("places.json"),
    )


if __name__ == "__main__":
    main()
