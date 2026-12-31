"""Vector tiles: picking what the chart shows from Protomaps tiles, and enlarging them."""

import gzip
from collections.abc import Mapping
from typing import Any

import mapbox_vector_tile
import shapely
from shapely.geometry.base import BaseGeometry

from weather_router_map.cells import polygons_in

# Tile positions run from 0 to this number, from the top left.
TILE_EXTENT = 4096
# Shapes run on a little past the edge of a tile, so that no line shows between two tiles.
MARGIN = 64

# Inland lakes and borders are only there for the look, so one pixel of detail is enough. That
# is 8 steps. Lakes smaller than 8 by 8 pixels are left out.
LOOKS_TOLERANCE = 8
SMALLEST_WATER_AREA = 64 * 64

type Feature = dict[str, Any]
type Layers = Mapping[str, list[Feature]]

KEPT_PROPERTIES = ("kind", "kind_detail", "name", "name:en", "min_zoom", "population_rank")
BOUNDARY_KINDS = ("country", "region")
# The sea is left blank. It would be drawn over our own coastline, which is more detailed.
UNWANTED_WATER = ("ocean", "reef")


def pick_layers(protomaps_tile: bytes) -> Layers:
    """Keep inland water, place names and borders. The land comes from our own coastline."""
    layers = decode(protomaps_tile)
    picked = {
        "water": [
            feature
            for original in layers.get("water", [])
            if _kind(original) not in UNWANTED_WATER
            and (feature := _simplified_water(original)) is not None
        ],
        "places": layers.get("places", []) + [f for f in layers.get("earth", []) if _is_point(f)],
        "boundaries": [
            {**feature, "geometry": _simplified(feature)}
            for feature in layers.get("boundaries", [])
            if _kind(feature) in BOUNDARY_KINDS
        ],
    }
    return {
        name: [_with_kept_properties(feature) for feature in features]
        for name, features in picked.items()
        if features
    }


def enlarge(layers: Layers, column: int, row: int) -> Layers:
    """Return one quarter of a tile at twice the size. Row 0 is the top half."""
    half = TILE_EXTENT // 2
    west, north = column * half, row * half
    margin = MARGIN // 2
    window = shapely.box(west - margin, north - margin, west + half + margin, north + half + margin)
    enlarged: dict[str, list[Feature]] = {}
    for name, features in layers.items():
        for feature in features:
            shape = shapely.geometry.shape(feature["geometry"])
            valid = shape if shape.is_valid else shapely.make_valid(shape)
            part = _same_kind_of_shape(shapely.intersection(valid, window), shape)
            if part.is_empty:
                continue
            part = shapely.transform(part, lambda points: (points - [west, north]) * 2)
            enlarged.setdefault(name, []).append({**feature, "geometry": part})
    return enlarged


def encode(layers: Layers) -> bytes:
    tile = [{"name": name, "features": features} for name, features in layers.items()]
    options = {"y_coord_down": True, "extents": TILE_EXTENT}
    return bytes(mapbox_vector_tile.encode(tile, default_options=options))


def decode(tile: bytes) -> dict[str, list[Feature]]:
    layers = mapbox_vector_tile.decode(tile, default_options={"y_coord_down": True})
    for name, layer in layers.items():
        if layer["extent"] != TILE_EXTENT:
            raise ValueError(f"Layer {name} has a tile size of {layer['extent']}.")
    return {name: layer["features"] for name, layer in layers.items()}


def compress(tile: bytes) -> bytes:
    return gzip.compress(tile, compresslevel=9, mtime=0)


def _simplified_water(feature: Feature) -> Feature | None:
    """Named points stay as they are. Rivers drawn as a line are left out."""
    if _is_point(feature):
        return feature
    parts = [part for part in polygons_in(_simplified(feature)) if part.area >= SMALLEST_WATER_AREA]
    return {**feature, "geometry": shapely.union_all(parts)} if parts else None


def _simplified(feature: Feature) -> BaseGeometry:
    return shapely.simplify(shapely.geometry.shape(feature["geometry"]), LOOKS_TOLERANCE)


def _same_kind_of_shape(part: BaseGeometry, original: BaseGeometry) -> BaseGeometry:
    """Drop the loose points and lines left where a shape only touches the window."""
    kind = original.geom_type.removeprefix("Multi")
    pieces = shapely.get_parts(shapely.get_parts(part))
    return shapely.union_all([piece for piece in pieces if piece.geom_type == kind])


def _with_kept_properties(feature: Feature) -> Feature:
    properties = feature["properties"]
    kept = {key: properties[key] for key in KEPT_PROPERTIES if key in properties}
    return {"geometry": feature["geometry"], "properties": kept}


def _is_point(feature: Feature) -> bool:
    return bool(feature["geometry"]["type"] == "Point")


def _kind(feature: Feature) -> str:
    return str(feature["properties"].get("kind"))
