import shapely

from weather_router_map.map_tiles import decode, encode, enlarge, pick_layers


def feature(shape: shapely.geometry.base.BaseGeometry, **properties: object) -> dict[str, object]:
    return {"geometry": shape, "properties": properties}


def test_only_inland_water_names_and_borders_are_kept() -> None:
    tile = encode(
        {
            "water": [
                feature(shapely.box(0, 0, 900, 900), kind="ocean"),
                feature(shapely.box(1000, 1000, 1900, 1900), kind="lake", wikidata="Q1"),
                feature(shapely.box(3000, 3000, 3010, 3010), kind="lake"),
            ],
            "boundaries": [
                feature(shapely.LineString([(0, 0), (900, 900)]), kind="country"),
                feature(shapely.LineString([(0, 900), (900, 0)]), kind="county"),
            ],
            "roads": [feature(shapely.LineString([(0, 0), (9, 9)]), kind="highway")],
            "earth": [
                feature(shapely.box(0, 0, 4096, 4096), kind="earth"),
                feature(shapely.Point(7, 7), kind="island", name="Bird Rock"),
            ],
        }
    )
    picked = pick_layers(tile)
    assert {name: [f["properties"] for f in features] for name, features in picked.items()} == {
        "water": [{"kind": "lake"}],
        "boundaries": [{"kind": "country"}],
        "places": [{"kind": "island", "name": "Bird Rock"}],
    }


def test_a_quarter_of_a_tile_is_drawn_twice_as_large() -> None:
    layers = {
        "places": [
            feature(shapely.Point(3000, 100), name="Newport"),
            feature(shapely.Point(100, 3000), name="Hamilton"),
        ]
    }
    tile = decode(encode(enlarge(layers, column=1, row=0)))
    [place] = tile["places"]
    assert place["properties"] == {"name": "Newport"}
    assert list(place["geometry"]["coordinates"]) == [2 * (3000 - 2048), 200]
