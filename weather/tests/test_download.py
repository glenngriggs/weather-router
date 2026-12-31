import threading
import urllib.request
from collections.abc import Iterator
from email.message import Message
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import ClassVar
from urllib.error import HTTPError

import pytest

from weather_router_wind import download
from weather_router_wind.download import ByteRange, DownloadError, MissingFileError, PartsReader


def test_whole_file_instead_of_a_range_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(download, "_get", lambda url, headers: (200, b"the whole file"))
    with pytest.raises(DownloadError, match="ignored the byte range"):
        download.read_range("https://example.org/file", ByteRange(0, 3))


@pytest.mark.parametrize(("status", "is_missing"), [(404, True), (403, False)])
def test_only_a_404_means_that_a_file_is_missing(
    monkeypatch: pytest.MonkeyPatch, status: int, is_missing: bool
) -> None:
    def refuse(request: urllib.request.Request, timeout: float) -> None:
        raise HTTPError(request.full_url, status, "Refused", Message(), None)

    monkeypatch.setattr(urllib.request, "urlopen", refuse)
    with pytest.raises(DownloadError) as caught:
        download.read_file("https://example.org/file")
    assert isinstance(caught.value, MissingFileError) == is_missing


class RangeServer(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    content = b"0123456789"
    connections: ClassVar[set[int]] = set()

    def do_GET(self) -> None:
        self.connections.add(self.client_address[1])
        if self.path == "/refused":
            self.answer(403, b"")
            return
        first, last = self.headers["Range"].removeprefix("bytes=").split("-")
        self.answer(206, self.content[int(first) : int(last) + 1])

    def answer(self, status: int, body: bytes) -> None:
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        """Keep the output of the tests clean."""


@pytest.fixture
def server_url() -> Iterator[str]:
    RangeServer.connections.clear()
    with ThreadingHTTPServer(("127.0.0.1", 0), RangeServer) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        yield f"http://127.0.0.1:{server.server_port}"
        server.shutdown()


def test_parts_come_over_one_connection(server_url: str) -> None:
    reader = PartsReader(f"{server_url}/file")

    assert reader.read(ByteRange(0, 3)) == b"0123"
    assert reader.read(ByteRange(7, 9)) == b"789"
    assert len(RangeServer.connections) == 1


def test_a_refused_part_is_an_error(server_url: str) -> None:
    reader = PartsReader(f"{server_url}/refused")

    with pytest.raises(DownloadError, match="403"):
        reader.read(ByteRange(0, 3))
