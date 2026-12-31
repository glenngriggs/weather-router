import pytest

from weather_router_wind import download
from weather_router_wind.download import ByteRange, DownloadError


def test_whole_file_instead_of_a_range_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(download, "_get", lambda url, headers: (200, b"the whole file"))
    with pytest.raises(DownloadError, match="ignored the byte range"):
        download.read_range("https://example.org/file", ByteRange(0, 3))
