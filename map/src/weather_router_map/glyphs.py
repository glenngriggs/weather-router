"""Turns the B612 font into the glyph files that MapLibre reads."""

import shutil
import subprocess
from pathlib import Path

GLYPH_TOOL = Path(__file__).parents[2] / "glyphs"
TIMEOUT_S = 300


def write_glyphs(fonts: dict[str, Path], font_license: Path, work_folder: Path, out: Path) -> None:
    """Write one folder per font, with the name that a map style uses for it."""
    tool = work_folder / "glyph-tool"
    shutil.copytree(GLYPH_TOOL, tool, dirs_exist_ok=True)
    subprocess.run(
        ["npm", "ci", "--no-audit", "--no-fund"], cwd=tool, check=True, timeout=TIMEOUT_S
    )
    for name, font in fonts.items():
        folder = out / name
        folder.mkdir(parents=True)
        subprocess.run(
            ["node", tool / "make_glyphs.cjs", font, folder], check=True, timeout=TIMEOUT_S
        )
    shutil.copyfile(font_license, out / "OFL.txt")
