"""Makes the small files that the site needs and cannot fetch itself, because their sources do
not let web pages read them. docs/SITE_DATA.md describes them."""

import json
import sys
from collections.abc import Callable
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path

from weather_router_wind import download
from weather_router_wind.download import DownloadError
from weather_router_wind.lake_waves import LAKES, fetch_lake_waves, newest_run
from weather_router_wind.observations import SITE_DATA_URL, fetch_observations
from weather_router_wind.wind_file import encode_wave_file, unpack

OBSERVATIONS_FILE = "observations.json"
LAKE_WAVES_FOLDER = "lake-waves"
STATUS_FILE = "status.json"


# A forecast of lake waves reaches 5 days ahead. After two days without a newer one, the site
# is better off with the waves of ECMWF.
LONGEST_KEPT_S = 48 * 3600


@dataclass(frozen=True)
class PartStatus:
    """The time is missing if there is no file. A problem with a time means older or fewer data."""

    newest_data_unix_s: int | None
    problem: str | None


def publish(folder: Path) -> None:
    """Write every part that can be made, and in the status file what became of each one."""
    folder.mkdir(parents=True, exist_ok=True)
    _remove_old_files(folder)
    status = {
        "observations": _make_part("observations", lambda: _write_observations(folder)),
        "lake_waves": _make_part("lake waves", lambda: _write_lake_waves(folder)),
    }
    content = {name: asdict(part) for name, part in status.items()}
    written = {path.stem for path in (folder / LAKE_WAVES_FOLDER).glob("*.wind")}
    content["lake_waves"]["areas"] = {
        lake: asdict(box) for lake, box in LAKES.items() if lake in written
    }
    (folder / STATUS_FILE).write_text(json.dumps(content))


def _make_part(name: str, write: Callable[[], PartStatus]) -> PartStatus:
    try:
        return write()
    # Whatever goes wrong with one source, the others still have to be published.
    except Exception as error:
        problem = _describe(error)
        print(f"No {name}. {problem}", file=sys.stderr)
        return PartStatus(None, problem)


def _describe(error: Exception) -> str:
    return f"{type(error).__name__}: {error}"


def _write_observations(folder: Path) -> PartStatus:
    observations = fetch_observations(datetime.now(UTC))
    (folder / OBSERVATIONS_FILE).write_text(observations.json_text)
    return PartStatus(observations.newest_hour_unix_s, observations.problem)


def _write_lake_waves(folder: Path) -> PartStatus:
    """Newest data means the start of the model run, when its newest measurements were taken."""
    now_unix_s = int(datetime.now(UTC).timestamp())
    published, run_times = _read_published_lakes(now_unix_s)
    problem = None
    try:
        newest = newest_run(datetime.fromtimestamp(now_unix_s, UTC))
        newest_unix_s = int(newest.timestamp())
        # The job runs more often than the model. The same run is not downloaded twice.
        if run_times != {newest_unix_s}:
            forecasts = fetch_lake_waves(newest)
            files = {lake: encode_wave_file(waves) for lake, waves in forecasts.items()}
            _write_lake_files(folder, files)
            return PartStatus(newest_unix_s, None)
    except Exception as error:
        if not run_times or now_unix_s - min(run_times) > LONGEST_KEPT_S:
            raise
        problem = _describe(error)
        print(f"Keeping older lake waves. {problem}", file=sys.stderr)
    _write_lake_files(folder, published)
    return PartStatus(min(run_times), problem)


def _read_published_lakes(now_unix_s: int) -> tuple[dict[str, bytes], set[int]]:
    """Return the lake files that are on the site now, and the model runs they are from.

    The run comes from each file itself, so an old file never gets a new time.
    """
    files: dict[str, bytes] = {}
    run_times: set[int] = set()
    for lake in LAKES:
        try:
            content = download.read_file(f"{SITE_DATA_URL}/{LAKE_WAVES_FOLDER}/{lake}.wind")
            header, _ = unpack(content)
            run_time_unix_s = header["run_time_unix_s"]
            if not 0 < run_time_unix_s <= now_unix_s:
                raise ValueError(f"its model run at {run_time_unix_s} is in the future")
        except (DownloadError, ValueError, KeyError, TypeError) as error:
            # A lake that is covered with ice has no file, so this is not always a fault.
            print(f"The site has no waves for {lake} to keep: {error!r}", file=sys.stderr)
            continue
        files[lake] = content
        run_times.add(run_time_unix_s)
    return files, run_times


def _write_lake_files(folder: Path, files: dict[str, bytes]) -> None:
    (folder / LAKE_WAVES_FOLDER).mkdir(exist_ok=True)
    for lake, content in files.items():
        (folder / LAKE_WAVES_FOLDER / f"{lake}.wind").write_bytes(content)


def _remove_old_files(folder: Path) -> None:
    """Without this, a part that fails would leave its old file there as if it were new."""
    old = [folder / OBSERVATIONS_FILE, folder / STATUS_FILE]
    for path in [*old, *(folder / LAKE_WAVES_FOLDER).glob("*.wind")]:
        path.unlink(missing_ok=True)
