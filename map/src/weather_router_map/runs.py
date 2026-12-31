"""Finds unbroken runs in a row of flags."""

import numpy as np
import numpy.typing as npt


def runs_of_true(flags: npt.NDArray[np.bool_]) -> list[tuple[int, int]]:
    """Return the first and one past the last index of each run of true values."""
    padded = np.concatenate(([False], flags, [False]))
    changes = np.flatnonzero(padded[1:] != padded[:-1])
    return [(int(start), int(end)) for start, end in changes.reshape(-1, 2)]
