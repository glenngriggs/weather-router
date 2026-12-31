"""Downloads the source files once and keeps them in a cache folder outside the repo."""

import hashlib
import http.client
import json
import shutil
import time
import urllib.request
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

USER_AGENT = "weather-router/0.1"
TIMEOUT_S = 60
ATTEMPTS = 3
PAUSE_S = 10
NOTE = "source.json"

type Note = dict[str, str | None]


class DownloadError(Exception):
    """A file could not be fetched. The message says which one and why."""


@dataclass(frozen=True)
class Source:
    """One file on the web. Files that never change have a checksum."""

    name: str
    url: str
    sha256: str | None = None
    file_name: str | None = None  # Taken from the address if there is none.


def fetch(source: Source, cache_folder: Path) -> Path:
    """Return the file from the cache, after downloading it if it is missing or damaged."""
    file = _place(source, cache_folder)
    if is_in_cache(source, cache_folder):
        return file
    if file.exists():
        print(f"{file} is not what was downloaded, so it is fetched again.", flush=True)
    # Each download gets its own folder, so nothing in it can stand in for another file.
    folder = file.parent
    folder.mkdir(parents=True, exist_ok=True)
    unfinished = file.with_name(file.name + ".part")
    print(f"Downloading {source.name} from {source.url.partition('?')[0]}", flush=True)
    for attempt in range(1, ATTEMPTS + 1):
        try:
            last_modified = _download(source.url, unfinished)
            break
        except (OSError, http.client.HTTPException) as error:
            if attempt == ATTEMPTS:
                raise DownloadError(f"{source.url} could not be downloaded: {error}") from error
            time.sleep(PAUSE_S * attempt)
    sha256 = checksum(unfinished)
    if source.sha256 not in (None, sha256):
        raise DownloadError(f"{source.url} has checksum {sha256}, not {source.sha256}.")
    note = {
        "url": source.url,
        "last_modified": last_modified,
        "downloaded": f"{datetime.now(UTC):%Y-%m-%d}",
        "sha256": sha256,
    }
    (folder / NOTE).write_text(json.dumps(note, indent=2) + "\n")
    unfinished.rename(file)
    return file


def is_in_cache(source: Source, cache_folder: Path) -> bool:
    """Whether the file is there and still has the checksum it was downloaded with."""
    file = _place(source, cache_folder)
    note = file.parent / NOTE
    if not file.exists() or not note.exists():
        return False
    noted = json.loads(note.read_text())
    if noted["url"] != source.url or source.sha256 not in (None, noted["sha256"]):
        return False
    return bool(checksum(file) == noted["sha256"])


def source_notes(sources: Iterable[Source], cache_folder: Path) -> list[Note]:
    """What finished files were made from, and how old that is."""
    return [
        {"name": source.name, **json.loads((cache_folder / source.name / NOTE).read_text())}
        for source in sources
    ]


def write_notes(notes: list[Note], folder: Path) -> None:
    (folder / NOTE).write_text(json.dumps(notes, indent=2) + "\n")


def checksum(file: Path) -> str:
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _place(source: Source, cache_folder: Path) -> Path:
    return cache_folder / source.name / (source.file_name or source.url.rsplit("/", 1)[-1])


def _download(url: str, file: Path) -> str | None:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=TIMEOUT_S) as response, file.open("wb") as out:
        shutil.copyfileobj(response, out, length=1 << 20)
        expected_bytes = response.headers["Content-Length"]
        # Without a length or numbered parts, a file that was cut off looks like a whole one.
        if expected_bytes is None and not response.chunked:
            raise OSError("the server does not say how long the file is")
        if expected_bytes is not None and out.tell() != int(expected_bytes):
            raise OSError(f"got {out.tell()} of {expected_bytes} bytes")
        last_modified = response.headers["Last-Modified"]
        return None if last_modified is None else str(last_modified)
