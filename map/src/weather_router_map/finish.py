"""Puts finished files in place, but only when every check has passed."""

import os
import shutil
import sys
from collections.abc import Collection
from pathlib import Path


def install(new: Path, out: Path, failures: int, outdated: Collection[str] = ()) -> None:
    """Put the new folder in the place of the old one, which is deleted.

    What is outdated was made from the old files, and has to be made again.
    """
    if failures:
        sys.exit(f"{failures} checks failed. {out} is unchanged, the new files are in {new}.")
    finish_last_install(out)
    made = {item.name for item in new.iterdir()}
    others = (
        sorted({item.name for item in out.iterdir()} - made - {*outdated}) if out.exists() else []
    )
    if others:
        # Replacing the folder would delete these, and we did not make them.
        sys.exit(
            f"{out} also holds {', '.join(others)}. Move that first. The new files are in {new}."
        )
    swap, arriving, leaving = _swap_folders(out)
    swap.mkdir(parents=True)
    # It is next to the finished files, which are in the repo.
    (swap / ".gitignore").write_text("*\n")
    # This can be a copy from another disk. After it, the swap itself is only two renames.
    shutil.move(new, arriving)
    if out.exists():
        os.rename(out, leaving)
    os.rename(arriving, out)
    _remove(swap)


def finish_last_install(out: Path) -> None:
    """Clean up after an install that was killed.

    The old folder only leaves when the new one is complete. So if there is no finished folder
    between the two renames, the new one can take its place.
    """
    swap, arriving, leaving = _swap_folders(out)
    if not out.exists() and leaving.exists():
        os.rename(arriving, out)
        print(f"The last install of {out} was cut off and is finished now.", flush=True)
    _remove(swap)


def empty_folder(folder: Path) -> Path:
    _remove(folder)
    folder.mkdir(parents=True)
    return folder


def _swap_folders(out: Path) -> tuple[Path, Path, Path]:
    swap = out.parent / f".{out.name}-swap"
    return swap, swap / "arriving", swap / "leaving"


def _remove(path: Path) -> None:
    if path.exists():
        shutil.rmtree(path)
