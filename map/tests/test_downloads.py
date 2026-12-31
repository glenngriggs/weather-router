"""Downloads from a small server on this machine, and the swap of finished files."""

import contextlib
import http.server
import os
import threading
from collections.abc import Iterator
from pathlib import Path

import pytest

from weather_router_map import downloads
from weather_router_map.downloads import DownloadError, Source, fetch, source_notes, write_notes
from weather_router_map.finish import finish_last_install, install


class Server(http.server.HTTPServer):
    body = b"whole file"
    stated_length: int | None = len(body)

    @property
    def address(self) -> str:
        return f"http://127.0.0.1:{self.server_port}/file.zip"


class Answer(http.server.BaseHTTPRequestHandler):
    server: Server

    def do_GET(self) -> None:
        self.send_response(200)
        if self.server.stated_length is not None:
            self.send_header("Content-Length", str(self.server.stated_length))
        self.end_headers()
        self.wfile.write(self.server.body)

    def log_message(self, *_: object) -> None:
        pass


@pytest.fixture
def server(monkeypatch: pytest.MonkeyPatch) -> Iterator[Server]:
    monkeypatch.setattr(downloads, "PAUSE_S", 0)
    with Server(("127.0.0.1", 0), Answer) as running:
        threading.Thread(target=running.serve_forever, daemon=True).start()
        yield running
        running.shutdown()


@pytest.mark.parametrize("stated_length", [1000, None])
def test_a_download_that_was_cut_off_is_refused(
    server: Server, tmp_path: Path, stated_length: int | None
) -> None:
    server.stated_length = stated_length
    source = Source("land", server.address)
    with pytest.raises(DownloadError):
        fetch(source, tmp_path)
    assert not (tmp_path / "land" / "file.zip").exists()


def test_a_download_with_the_wrong_checksum_is_refused(server: Server, tmp_path: Path) -> None:
    with pytest.raises(DownloadError):
        fetch(Source("tool", server.address, sha256="0" * 64), tmp_path)


def test_a_file_that_was_damaged_in_the_cache_is_fetched_again(
    server: Server, tmp_path: Path
) -> None:
    source = Source("land", server.address)
    file = fetch(source, tmp_path)
    file.write_bytes(b"whole fil")
    server.body = b"newer file"
    assert fetch(source, tmp_path).read_bytes() == b"newer file"
    # A good file stays, whatever the server has now.
    server.body = b"third file"
    assert fetch(source, tmp_path).read_bytes() == b"newer file"


def test_the_finished_files_name_their_sources(server: Server, tmp_path: Path) -> None:
    source = Source("land", server.address)
    fetch(source, tmp_path)
    write_notes(source_notes([source], tmp_path), tmp_path)
    note = (tmp_path / "source.json").read_text()
    assert all(part in note for part in (server.address, "downloaded", "sha256"))


def new_and_old(folder: Path) -> tuple[Path, Path]:
    new, out = folder / "new", folder / "out"
    for place, text in ((new, "new"), (out, "old")):
        (place / "land").mkdir(parents=True)
        (place / "land" / "tiles.json").write_text(text)
        (place / "base.pmtiles").write_text(text)
    (out / "land" / "gone.bin").write_text("old")
    return new, out


def ages(out: Path) -> set[str]:
    return {file.read_text() for file in out.rglob("*") if file.is_file()}


def test_a_failed_check_leaves_the_old_files_and_is_an_error(tmp_path: Path) -> None:
    new, out = new_and_old(tmp_path)
    with pytest.raises(SystemExit) as stopped:
        install(new, out, failures=1)
    assert stopped.value.code not in (0, None)
    assert ages(out) == {"old"}


def test_good_files_replace_the_old_folder_as_a_whole(tmp_path: Path) -> None:
    new, out = new_and_old(tmp_path)
    install(new, out, failures=0)
    assert ages(out) == {"new"}
    assert not (out / "land" / "gone.bin").exists()
    assert [item.name for item in tmp_path.iterdir()] == ["out"]


def test_a_folder_with_other_files_in_it_is_never_replaced(tmp_path: Path) -> None:
    new, out = new_and_old(tmp_path)
    (out / "letter.txt").write_text("old")
    with pytest.raises(SystemExit):
        install(new, out, failures=0)
    assert ages(out) == {"old"}


@pytest.mark.parametrize("last_step", range(4))
def test_an_install_that_was_killed_leaves_no_mixture(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, last_step: int
) -> None:
    new, out = new_and_old(tmp_path)
    steps = iter(range(100))
    rename = os.rename

    def rename_or_die(source: Path, target: Path) -> None:
        if next(steps) == last_step:
            raise KeyboardInterrupt
        rename(source, target)

    with monkeypatch.context() as patched:
        patched.setattr(os, "rename", rename_or_die)
        with contextlib.suppress(KeyboardInterrupt):
            install(new, out, failures=0)
    assert len(ages(out)) <= 1
    # The next run puts a whole folder back if there is none.
    finish_last_install(out)
    assert ages(out) in ({"old"}, {"new"})
    assert {item.name for item in tmp_path.iterdir()} <= {"new", "out"}
