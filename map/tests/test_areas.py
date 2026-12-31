"""The areas on real places."""

import math

import shapely

from weather_router_map.areas import CHART_AREAS, DETAILED_AREAS
from weather_router_map.cells import Cell
from weather_router_map.known_channels import CHANNELS, SHOALS
from weather_router_map.known_places import HARBORS, STRUCTURES, WALLS


def test_every_known_harbor_and_breakwater_is_in_a_detailed_area() -> None:
    detailed = {cell for area in DETAILED_AREAS.values() for cell in area.cells()}
    corners = [corner for _, start, finish in (*HARBORS, *WALLS) for corner in (start, finish)]
    corners += [(place.lat_deg, place.lon_deg) for place in STRUCTURES]
    for lat_deg, lon_deg in corners:
        assert Cell(math.floor(lat_deg), math.floor(lon_deg)) in detailed, (lat_deg, lon_deg)


def test_every_known_channel_and_shoal_is_in_the_chart_areas() -> None:
    charted = shapely.union_all([shapely.Polygon(corners) for corners in CHART_AREAS.values()])
    for channel in CHANNELS:
        for place in (channel.start, channel.finish):
            assert charted.contains(shapely.Point(place.lon_deg, place.lat_deg)), channel.name
    for shoal in SHOALS:
        corners = shapely.box(shoal.west_deg, shoal.south_deg, shoal.east_deg, shoal.north_deg)
        assert charted.contains(corners), shoal.name
