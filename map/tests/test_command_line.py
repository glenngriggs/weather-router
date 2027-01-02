"""The build as a whole, with every slow step replaced."""

import json
from pathlib import Path

import pytest

from weather_router_map import command_line, protomaps, sources
from weather_router_map.command_line import MAP_FOLDER, SHALLOW_FOLDER
from weather_router_map.protomaps import fetch_names


@pytest.fixture
def quick_steps(monkeypatch: pytest.MonkeyPatch) -> pytest.MonkeyPatch:
    def nothing(*_: object) -> None:
        pass

    def write_folder(*arguments: object) -> None:
        folder = arguments[-1]
        assert isinstance(folder, Path)
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "made").write_text("new")

    def write_file(*arguments: object) -> None:
        file = arguments[-1]
        assert isinstance(file, Path)
        file.write_text("new")

    for step in ("fetch", "join_extracts", "shores_of_the_world"):
        monkeypatch.setattr(command_line, step, nothing)
    for step in ("write_land_files", "write_glyphs", "write_banks_files", "write_shallow_files"):
        monkeypatch.setattr(command_line, step, write_folder)
    monkeypatch.setattr(command_line, "write_base_map", write_file)
    monkeypatch.setattr(command_line, "source_notes", lambda *_: [{"name": "made up"}])
    monkeypatch.setattr(command_line, "names_notes", lambda _: [{"name": "names"}])
    monkeypatch.setattr(command_line, "fetch_obstacles", lambda _: ([], []))
    monkeypatch.setattr(command_line, "fetch_names", lambda _: (Path("world"), Path("regions")))
    return monkeypatch


@pytest.mark.parametrize("command", ["build", "shallow"])
@pytest.mark.parametrize("is_good", [True, False])
def test_files_are_installed_only_when_the_checks_pass(
    quick_steps: pytest.MonkeyPatch, tmp_path: Path, command: str, is_good: bool
) -> None:
    out = tmp_path / "out"
    failures = [] if is_good else ["land: Beaver Island"]
    quick_steps.setattr(command_line, "check_coast", lambda _: failures)
    quick_steps.setattr(command_line, "check_shallow_files", lambda *_: len(failures))
    arguments = ["map", command, "--cache", str(tmp_path / "cache"), "--out", str(out)]
    quick_steps.setattr("sys.argv", arguments)
    if is_good:
        command_line.main()
    else:
        with pytest.raises(SystemExit) as stopped:
            command_line.main()
        assert stopped.value.code not in (0, None)
    assert out.exists() == is_good
    if command == "build" and is_good:
        assert {item.name for item in out.iterdir()} == {
            "LICENSE.txt",
            "base.pmtiles",
            "glyphs",
            "land",
            "source.json",
        }


def test_new_land_throws_out_the_depths_that_hold_the_old_one(
    quick_steps: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    out = tmp_path / "out"
    for folder in command_line.DEPTH_FOLDERS:
        (out / folder).mkdir(parents=True)
    quick_steps.setattr(command_line, "check_coast", lambda _: [])
    quick_steps.setattr(
        "sys.argv", ["map", "build", "--cache", str(tmp_path / "cache"), "--out", str(out)]
    )
    command_line.main()
    assert not any((out / folder).exists() for folder in command_line.DEPTH_FOLDERS)


def test_the_site_gets_the_depths_next_to_the_land(
    quick_steps: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    shallow, out = tmp_path / "shallow", tmp_path / "out"
    (shallow / "noaa-charts").mkdir(parents=True)
    (shallow / "banks").mkdir()
    for name in ("coverage.json", "source.json"):
        (shallow / "noaa-charts" / name).write_text("{}")

    def draw(_: object, work_folder: Path) -> Path:
        (work_folder / "earth.pmtiles").write_text("tiles")
        return work_folder / "earth.pmtiles"

    quick_steps.setattr(command_line, "write_area_tiles", draw)
    quick_steps.setattr(command_line, "write_with_land", lambda *folders: folders[-1].mkdir())
    quick_steps.setattr("sys.argv", ["map", "depths", "--shallow", str(shallow), "--out", str(out)])
    command_line.main()
    # Again, as after a new build of the land. The files of the first time must not be in the way.
    command_line.main()
    charts = out / "noaa-charts"
    assert (charts / "AGREEMENT.txt").read_bytes() == command_line.AGREEMENT.read_bytes()
    assert {item.name for item in charts.iterdir()} == {
        "AGREEMENT.txt",
        "LICENSE.txt",
        "coverage.json",
        "source.json",
        "shallow-3ft",
        "shallow-3ft.pmtiles",
        "shallow-6ft",
        "shallow-6ft.pmtiles",
        "shallow-12ft",
        "shallow-12ft.pmtiles",
    }
    assert (out / "banks").exists()


def test_the_shallow_files_stay_out_of_the_site() -> None:
    web = Path(command_line.__file__).parents[3] / "web"
    assert MAP_FOLDER.is_relative_to(web)
    assert not SHALLOW_FOLDER.is_relative_to(web)


def test_the_names_are_noted_with_a_checksum_and_a_damaged_file_is_replaced(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    made = []

    def extract(_tool: Path, build_url: str, out: Path, *_options: str) -> None:
        made.append(out.name)
        out.write_text(build_url + out.name)

    monkeypatch.setattr(protomaps, "_extract", extract)
    monkeypatch.setattr(protomaps, "_newest_build", lambda: "https://example.org/map.pmtiles")
    monkeypatch.setattr(protomaps, "_unpack_tool", lambda _: Path("tool"))
    world, regions = fetch_names(tmp_path)
    notes = json.loads((tmp_path / "protomaps" / "source.json").read_text())
    assert all(note.keys() >= {"name", "url", "downloaded", "sha256"} for note in notes)
    assert len({note["sha256"] for note in notes}) == 2
    fetch_names(tmp_path)
    assert len(made) == 2
    regions.write_text("cut off")
    fetch_names(tmp_path)
    assert len(made) == 4
    assert regions.read_text() != "cut off"
    assert world.exists()


def test_hawaii_and_the_caribbean_have_an_extract() -> None:
    names = {source.name for source in sources.OSM_EXTRACTS}
    assert names >= {"osm-hawaii", "osm-central-america", "osm-ontario", "osm-florida"}
