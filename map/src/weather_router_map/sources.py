"""Where everything comes from. docs/SOURCES.md lists the licenses."""

from weather_router_map.downloads import Source

GEOFABRIK = "https://download.geofabrik.de"
OSMDATA = "https://osmdata.openstreetmap.de/download"

FULL_LAND = Source("land-full", f"{OSMDATA}/land-polygons-complete-4326.zip")

# Every state with a shore on the sea or the Great Lakes.
STATES_WITH_WATER = (
    "alabama",
    "alaska",
    "california",
    "connecticut",
    "delaware",
    "district-of-columbia",
    "florida",
    "georgia",
    "hawaii",
    "illinois",
    "indiana",
    "louisiana",
    "maine",
    "maryland",
    "massachusetts",
    "michigan",
    "minnesota",
    "mississippi",
    "new-hampshire",
    "new-jersey",
    "new-york",
    "north-carolina",
    "ohio",
    "oregon",
    "pennsylvania",
    "puerto-rico",
    "rhode-island",
    "south-carolina",
    "texas",
    "virginia",
    "washington",
    "wisconsin",
)

# Many marinas lie in a basin that was dug behind the beach, and the coastline runs past them.
# Central America comes with all islands of the Bahamas and the Caribbean.
PLACES_WITH_WATER = (
    *(f"north-america/us/{state}" for state in STATES_WITH_WATER),
    "north-america/canada/ontario",
    "central-america",
)

OSM_EXTRACTS = tuple(
    Source(f"osm-{place.rsplit('/', 1)[-1]}", f"{GEOFABRIK}/{place}-latest.osm.pbf")
    for place in PLACES_WITH_WATER
)

PMTILES_TOOL = Source(
    "pmtiles-tool",
    "https://github.com/protomaps/go-pmtiles/releases/download/v1.31.2/"
    "go-pmtiles_1.31.2_Linux_x86_64.tar.gz",
    sha256="3ed7dbf4ec2e6dfe5e25b6f70d1ffc932729f93c86db353bf514dd71010a312f",
)

B612 = "https://raw.githubusercontent.com/polarsys/b612/1.008"
B612_REGULAR = Source(
    "font-regular",
    f"{B612}/fonts/ttf/B612-Regular.ttf",
    sha256="139dce659100a83bf95b48474696e448bee95631ef84fd3d0437ced2bf33cf73",
)
B612_BOLD = Source(
    "font-bold",
    f"{B612}/fonts/ttf/B612-Bold.ttf",
    sha256="91749541ac7b2c328b58832b7e2c4df809d7e2ba38d62a3a5aa3f8e38b271814",
)
B612_LICENSE = Source(
    "font-license",
    f"{B612}/OFL.txt",
    sha256="a815f65bc72d90494b01842d3171f7cb0f9f935e023d9cc260904d221ef1064a",
)

# NOAA's user agreement for these: https://www.charts.noaa.gov/ENCs/ENC_Agreement.shtml
NOAA_CHARTS = Source("noaa-charts", "https://www.charts.noaa.gov/ENCs/All_ENCs.zip")
NOAA_CATALOG = Source("noaa-catalog", "https://www.charts.noaa.gov/ENCs/ENCProdCat.xml")
