"""Runs steps in processes of their own."""

from multiprocessing import get_context
from multiprocessing.pool import Pool

# Two, because each one can need more than 1 GB.
PROCESSES = 2


def workers(processes: int = PROCESSES) -> Pool:
    """Start fresh processes. A normal pool copies all shapes in memory to each of them."""
    return get_context("spawn").Pool(processes)
