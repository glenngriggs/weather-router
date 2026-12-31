import urllib.request
from email.message import Message
from urllib.error import HTTPError

import pytest

from weather_router_wind import download
from weather_router_wind.download import ByteRange, DownloadError, MissingFileError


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
