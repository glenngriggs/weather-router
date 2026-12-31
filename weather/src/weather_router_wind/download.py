"""Reads files and file lists from public weather buckets."""

import http.client
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Mapping
from dataclasses import dataclass
from http import HTTPStatus
from xml.etree import ElementTree

USER_AGENT = "weather-router/0.1"
TIMEOUT_S = 30
ATTEMPTS = 3
FIRST_SERVER_ERROR = 500


class DownloadError(Exception):
    """A file could not be read. The message says which one and why."""


class MissingFileError(DownloadError):
    """The server says that there is no such file."""


@dataclass(frozen=True)
class ByteRange:
    """Bytes of one field in a larger file. No last byte means up to the end of the file."""

    first: int
    last: int | None


def read_file(url: str) -> bytes:
    _, body = _get(url, {})
    return body


def read_range(url: str, byte_range: ByteRange) -> bytes:
    last = "" if byte_range.last is None else byte_range.last
    status, body = _get(url, {"Range": f"bytes={byte_range.first}-{last}"})
    if status != HTTPStatus.PARTIAL_CONTENT:
        raise DownloadError(f"{url} ignored the byte range and answered {status}.")
    return body


def list_files(bucket_url: str, prefix: str) -> set[str]:
    """Return the names in a bucket that start with the prefix."""
    url = f"{bucket_url}/?{urllib.parse.urlencode({'prefix': prefix})}"
    try:
        listing = ElementTree.fromstring(read_file(url))
    except ElementTree.ParseError as error:
        raise DownloadError(f"{url} did not answer with a file list: {error}") from error
    if listing.findtext("{*}IsTruncated") != "false":
        raise DownloadError(f"{url} has more names than fit in one answer.")
    return {key.text for key in listing.iterfind("{*}Contents/{*}Key") if key.text}


def _get(url: str, headers: Mapping[str, str]) -> tuple[int, bytes]:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, **headers})
    for attempt in range(1, ATTEMPTS + 1):
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT_S) as response:
                return response.status, response.read()
        except urllib.error.HTTPError as error:
            kind = MissingFileError if error.code == HTTPStatus.NOT_FOUND else DownloadError
            problem = kind(f"{url} answered {error.code} {error.reason}.")
            if error.code < FIRST_SERVER_ERROR:
                raise problem from error
        except (OSError, http.client.HTTPException) as error:
            problem = DownloadError(f"{url} could not be read: {error}")
        if attempt < ATTEMPTS:
            time.sleep(attempt)
    raise problem
