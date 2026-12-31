# /// script
# requires-python = ">=3.12"
# dependencies = ["pyshp==3.2.1"]
# ///
"""Makes the files for the tests from what was published during past storms.

The storm map service has nothing to show while there is no storm. Its fields have the names
of those in the shapefiles of the National Hurricane Center (NHC), in lower case. So past
shapefiles, written as GeoJSON, stand in for its answers. The texts come from the
text archive of the Iowa Environmental Mesonet.

uv run make_test_files.py && npx prettier --write *.json
"""

import io
import json
import time
import urllib.request
import zipfile
from pathlib import Path

import shapefile

NHC = "https://www.nhc.noaa.gov/gis/forecast/archive/"
TEXTS = "https://mesonet.agron.iastate.edu/cgi-bin/afos/retrieve.py?fmt=text&limit=1"
# The latest offshore forecast for the Bahamas and the sea north of them at that time.
OFFSHORE = f"{TEXTS}&pil=OFFNT5&sdate=2024-10-10T00:00Z&edate=2024-10-10T06:00Z"
# The last advisory for Melissa, which was no longer tropical but still had 75 kn.
LAST_ADVISORY = f"{TEXTS}&pil=TCMAT3&sdate=2025-10-31T14:00Z&edate=2025-10-31T18:00Z"
# Every tenth corner keeps the shape and makes the files small.
EVERY_CORNER = 10
FOLDER = Path(__file__).parent


def download(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "weather-router/0.1"})
    time.sleep(1)
    with urllib.request.urlopen(request, timeout=60) as answer:
        return answer.read()


def read_layer(archive: zipfile.ZipFile, ending: str) -> dict[str, object]:
    name = next(name for name in archive.namelist() if name.endswith(f"{ending}.shp"))
    parts = {part: io.BytesIO(archive.read(name[:-3] + part)) for part in ("shp", "dbf")}
    features = []
    for row in shapefile.Reader(**parts).iterShapeRecords():
        corners = [list(corner) for corner in row.shape.points]
        is_point = len(corners) == 1
        geometry = {
            "type": "Point" if is_point else "Polygon",
            "coordinates": corners[0] if is_point else [corners[::EVERY_CORNER]],
        }
        properties = {field.lower(): value for field, value in row.record.as_dict().items()}
        features.append({"type": "Feature", "geometry": geometry, "properties": properties})
    return {"type": "FeatureCollection", "features": features}


def make_storm(name: str, storm_id: str, advisory: str) -> None:
    track = zipfile.ZipFile(io.BytesIO(download(f"{NHC}{storm_id}_5day_{advisory}.zip")))
    wind = zipfile.ZipFile(io.BytesIO(download(f"{NHC}{storm_id}_fcst_{advisory}.zip")))
    layers = {
        "points": read_layer(track, "5day_pts"),
        "cone": read_layer(track, "5day_pgn"),
        "wind": read_layer(wind, "forecastradii"),
    }
    (FOLDER / f"{name}.json").write_text(json.dumps(layers))


make_storm("milton", "al142024", "020")
# Dora crossed the date line.
make_storm("dora", "ep052023", "044")
(FOLDER / "milton_offshore.txt").write_bytes(download(OFFSHORE).replace(b"\r", b""))
(FOLDER / "melissa_last_advisory.txt").write_bytes(download(LAST_ADVISORY).replace(b"\r", b""))
