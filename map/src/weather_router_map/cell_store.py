"""Keeps the shapes of every cell on disk, because together they need far too much memory."""

import pickle
import shutil
from collections.abc import Iterable
from pathlib import Path

import shapely
from shapely.geometry.base import BaseGeometry

from weather_router_map.cells import Cell


class CellStore:
    """One file per cell and kind of shape. Only for files that this program writes itself."""

    def __init__(self, folder: Path) -> None:
        self._folder = folder

    def clear(self) -> None:
        shutil.rmtree(self._folder, ignore_errors=True)
        self._folder.mkdir(parents=True)

    def add(self, kind: str, cell: Cell, shapes: Iterable[BaseGeometry]) -> None:
        with self._file(kind, cell).open("ab") as stream:
            for shape in shapes:
                pickle.dump(shapely.to_wkb(shape), stream)

    def read(self, kind: str, cell: Cell) -> list[BaseGeometry]:
        file = self._file(kind, cell)
        shapes: list[BaseGeometry] = []
        if not file.exists():
            return shapes
        with file.open("rb") as stream:
            while stream.peek(1):
                shapes.append(shapely.from_wkb(pickle.load(stream)))
        return shapes

    def _file(self, kind: str, cell: Cell) -> Path:
        return self._folder / f"{kind}_{cell.south_deg}_{cell.west_deg}.pickle"
