import re
from dataclasses import replace

import pytest

from weather_router_boats.spec_files import Weight, all_boat_ids, read_specs

NEEDED = [
    "weight_sailing_kg",
    "mainsail_area_m2",
    "jib_area_m2",
    "beam_overall_m",
    "mast_height_above_water_m",
    "board_area_m2",
    "first_reef_true_wind_kn",
]


@pytest.mark.parametrize("boat_id", all_boat_ids())
def test_every_number_has_a_source_a_date_and_a_reason(boat_id: str) -> None:
    specs = read_specs(boat_id).content["specs"]
    assert set(NEEDED) <= set(specs)
    for name, spec in specs.items():
        assert spec["why"], name
        assert spec["values"], name
        for value in spec["values"]:
            assert value["source"].startswith("http"), name
            assert re.fullmatch(r"\d{4}-\d\d-\d\d", value["read_on"]), name


@pytest.mark.parametrize("boat_id", all_boat_ids())
def test_no_rating_is_used(boat_id: str) -> None:
    text = str(read_specs(boat_id).content)
    assert not re.search(r"\b(ORC|PHRF|MOCRA|IRC|IMS)\b", text)


@pytest.mark.parametrize("boat_id", all_boat_ids())
def test_weights_are_in_order(boat_id: str) -> None:
    weight = read_specs(boat_id).content["weight_kg"]
    light = weight["light"]
    assert light["low"] < light["middle"] < light["high"]
    assert light["middle"] < weight["loaded"]


@pytest.mark.parametrize("boat_id", all_boat_ids())
def test_the_sail_sets_have_the_areas_that_the_sources_give(boat_id: str) -> None:
    content = read_specs(boat_id).content
    areas = {spec["chosen"] for name, spec in content["specs"].items() if name.endswith("_area_m2")}
    full = content["sail_sets"][0]
    assert full["main_m2"] in areas
    assert full["headsail_m2"] in areas


@pytest.mark.parametrize("weight", Weight)
def test_each_weight_gives_its_own_boat(weight: Weight) -> None:
    f27 = read_specs("f-27")
    weights = f27.content["weight_kg"]
    in_file = {"low": weights["light"]["low"], "light": weights["light"]["middle"]}
    in_file |= {"high": weights["light"]["high"], "loaded": weights["loaded"]}
    assert f27.boat(weight).weight_kg == in_file[weight.value]


@pytest.mark.parametrize(
    ("boat_id", "missing"),
    [("j-109", "ballast_kg"), ("f-27", "float_length_m"), ("f-27", "float_centerline_spacing_m")],
)
def test_a_missing_number_stops_the_work(boat_id: str, missing: str) -> None:
    specs = read_specs(boat_id)
    rest = {name: spec for name, spec in specs.content["specs"].items() if name != missing}
    with pytest.raises(KeyError, match=missing):
        replace(specs, content=specs.content | {"specs": rest}).boat()
