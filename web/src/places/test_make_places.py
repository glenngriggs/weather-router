"""Run it with pytest. It loads nothing from the internet."""

import io
import json
import threading
import zipfile
from collections.abc import Iterator
from http.client import IncompleteRead
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import make_places
import pytest
from make_places import Place

TIME_ZONES = (
    "CountryCode\tTimeZoneId\nUS\tAmerica/New_York\nUS\tAmerica/Adak\nCA\tAmerica/Toronto\n"
)
REGIONS = {"US.RI": "Rhode Island", "US.AK": "Alaska"}


class Site(BaseHTTPRequestHandler):
    """Stands in for GeoNames. A test sets the body, and how long it claims to be."""

    body = b""
    missing_bytes = 0

    def do_GET(self) -> None:
        self.send_response(200)
        self.send_header("Content-Length", str(len(self.body) + self.missing_bytes))
        self.end_headers()
        self.wfile.write(self.body)

    def log_message(self, format: str, *args: object) -> None:
        pass


@pytest.fixture
def site(monkeypatch: pytest.MonkeyPatch) -> Iterator[type[Site]]:
    server = HTTPServer(("127.0.0.1", 0), Site)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(make_places, "GEONAMES", f"http://127.0.0.1:{server.server_port}/")
    monkeypatch.setattr(Site, "missing_bytes", 0)
    yield Site
    server.shutdown()
    server.server_close()


def row(geonames_id: int, name: str, kind: str, zone: str, **other: str) -> str:
    """A line of a GeoNames file, of a place in Rhode Island if nothing else is said."""
    fields = [str(geonames_id), name, name, "", "41.244", "-72.047", *kind.split("."), "US", ""]
    fields += [other.get("state", "RI"), "", "", "", "0", "", "0", zone, "2026-01-01"]
    fields[4], fields[5] = other.get("lat", fields[4]), other.get("lon", fields[5])
    return "\t".join(fields)


def zipped(*rows: str) -> bytes:
    file = io.BytesIO()
    with zipfile.ZipFile(file, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("US.txt", "\n".join(rows) + "\n")
    return file.getvalue()


def places_from(folder: Path, *rows: str) -> list[Place]:
    (folder / "US.zip").write_bytes(zipped(*rows))
    (folder / "timeZones.txt").write_text(TIME_ZONES)
    return list(make_places.read_places("US", REGIONS, folder))


def test_keeps_a_whole_download(site: type[Site], tmp_path: Path) -> None:
    site.body = zipped(row(1, "Newport", "H.HBR", "America/New_York"))
    path = make_places.download("US.zip", tmp_path)
    assert path.read_bytes() == site.body
    assert list(tmp_path.iterdir()) == [path]


def test_does_not_keep_a_cut_download(site: type[Site], tmp_path: Path) -> None:
    site.body, site.missing_bytes = b"US\tUnited St", 100
    with pytest.raises(IncompleteRead):
        make_places.download("countryInfo.txt", tmp_path)
    assert list(tmp_path.iterdir()) == []


@pytest.mark.parametrize("damage", ["cut", "changed", "not a zip"])
def test_does_not_keep_a_damaged_zip(site: type[Site], tmp_path: Path, damage: str) -> None:
    whole = zipped(*(row(i, f"Place {i}", "H.HBR", "America/New_York") for i in range(50)))
    middle = len(whole) // 3
    changed = whole[:middle] + bytes([whole[middle] ^ 0xFF]) + whole[middle + 1 :]
    site.body = {"cut": whole[:-40], "changed": changed, "not a zip": b"<html>Busy</html>"}[damage]
    with pytest.raises(ValueError, match=r"US\.zip is damaged"):
        make_places.download("US.zip", tmp_path)
    assert list(tmp_path.iterdir()) == []


def test_stops_without_the_land_files(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(make_places, "LAND_FOLDER", tmp_path)
    race_rock = Place("Race Rock", "Rhode Island", 41.244, -72.047, "", 1, False, False)
    with pytest.raises(FileNotFoundError):
        make_places.keep_near_water([race_rock])
    # A file that should be there is missing too, which must not look like open water.
    (tmp_path / "tiles.json").write_text('["40_-75"]')
    with pytest.raises(FileNotFoundError):
        make_places.keep_near_water([race_rock])
    (tmp_path / "tiles.json").write_text('["35_-75"]')
    assert make_places.keep_near_water([race_rock]) == [race_rock]


def test_takes_well_known_places_whatever_they_are(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(
        make_places, "WELL_KNOWN", {7: [("The Rock", "")], 8: [("Shoals", "US.AK")]}
    )
    places = places_from(
        tmp_path,
        row(7, "Race Rock", "T.BAR", "America/New_York"),
        row(8, "Isles of Shoals", "T.ISLS", "America/New_York", state="00"),
        row(9, "Other Rock", "T.BAR", "America/New_York"),
    )
    assert [(place.name, place.region) for place in places] == [
        ("The Rock", "Rhode Island"),
        ("Shoals", "Alaska"),
    ]


def test_every_well_known_place_has_to_be_found(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(make_places, "WELL_KNOWN", {7: [("Race Rock", "")], 8: [("Shoals", "")]})
    race_rock = Place("Race Rock", "Rhode Island", 41.244, -72.047, "", 1, False, False, True)
    with pytest.raises(ValueError, match="Shoals"):
        make_places.check_well_known([race_rock])


def test_a_well_known_place_keeps_its_position() -> None:
    known = Place("Sandy Hook", "New Jersey", 40.443, -73.988, "", 20_000, False, False, True)
    marina = Place("Sandy Hook", "New Jersey", 40.4, -73.98, "", 3000, True, False)
    assert make_places.merge_same([marina, known]) == [known]


def test_leaves_out_time_zones_that_are_plainly_wrong(tmp_path: Path) -> None:
    alaska = {"state": "AK"}
    places = places_from(
        tmp_path,
        row(1, "Newport", "H.HBR", "America/New_York"),
        row(2, "No zone", "H.HBR", ""),
        row(3, "Zone of another country", "H.HBR", "America/Toronto"),
        row(4, "Atka", "H.HBR", "America/Adak", **alaska, lat="52.2", lon="-174.2"),
        row(6, "Attu", "H.HBR", "America/Adak", **alaska, lat="52.9", lon="173.2"),
        row(7, "Saint George", "H.HBR", "America/Adak", **alaska, lat="56.6", lon="-169.56"),
        row(5, "Dutch Harbor", "H.HBR", "America/Adak", **alaska, lat="53.9", lon="-166.54"),
    )
    zones = {place.name: place.zone for place in places}
    assert zones == {
        "Newport": "America/New_York",
        "No zone": "",
        "Zone of another country": "",
        "Atka": "America/Adak",
        "Attu": "America/Adak",
        "Saint George": "",
        "Dutch Harbor": "",
    }


def test_writes_a_zone_only_where_it_differs(tmp_path: Path) -> None:
    zones = ["America/Detroit", "America/Detroit", "America/Menominee", ""]
    places = [
        Place(f"Harbor {i}", "Michigan", 45 + i, -87, zone, 3000 - i, True, False)
        for i, zone in enumerate(zones)
    ]
    make_places.write(places, {"Michigan": "MI"}, {"Michigan": "United States"}, tmp_path / "a")
    assert json.loads((tmp_path / "a").read_text()) == [
        {
            "name": "Michigan",
            "letters": "MI",
            "country": "United States",
            "zone": "America/Detroit",
            "places": [
                ["Harbor 0", 45, -87, 12],
                ["Harbor 1", 46, -87, 12],
                ["Harbor 2", 47, -87, 12, "America/Menominee"],
                ["Harbor 3", 48, -87, 12, ""],
            ],
        }
    ]
