"""The land file format. docs/LAND_FILE.md describes it."""

import gzip
from collections.abc import Iterable
from dataclasses import dataclass

import numpy as np
import numpy.typing as npt

# One row per point: longitude, then latitude, in hundred thousandths of a degree.
type Line = npt.NDArray[np.int64]

UNITS_PER_DEG = 100_000
MAGIC = b"WLND"
VERSION = 1
# Corner latitude, corner longitude, whether the corner is land, and the number of lines.
HEADER_NUMBERS = 4

PAYLOAD_BITS = 7
PAYLOAD_MASK = (1 << PAYLOAD_BITS) - 1
MORE_BYTES_FOLLOW = 1 << PAYLOAD_BITS


class LandFileError(ValueError):
    """The bytes are not a land file that this version can read."""


@dataclass(frozen=True)
class LandTile:
    """The coastlines of one tile, and whether the land starts right at its south west corner."""

    south_deg: int
    west_deg: int
    corner_is_land: bool
    lines: list[Line]


def encode_land_file(tile: LandTile) -> bytes:
    body = bytearray(MAGIC)
    body.append(VERSION)
    body += encode_varints(zigzag(np.array([tile.south_deg, tile.west_deg])).tolist())
    body.append(int(tile.corner_is_land))
    body += encode_varints([len(tile.lines)])
    for line in tile.lines:
        if len(line) < 2:
            raise ValueError("A coastline needs at least 2 points.")
        latitude_first = line[:, ::-1]
        changes = np.diff(latitude_first, axis=0, prepend=np.zeros((1, 2), dtype=np.int64))
        body += encode_varints([len(line)])
        body += encode_varints(zigzag(changes.ravel()).tolist())
    # A fixed time in the gzip header, so the same coast always gives the same bytes.
    return gzip.compress(bytes(body), compresslevel=9, mtime=0)


def decode_land_file(file_bytes: bytes) -> LandTile:
    body = gzip.decompress(file_bytes)
    header_size = len(MAGIC) + 1
    if body[:header_size] != MAGIC + bytes([VERSION]):
        raise LandFileError(f"This is not a land file of version {VERSION}.")
    # The land byte is 0 or 1, which reads the same as a varint.
    numbers = decode_varints(body[header_size:])
    if len(numbers) < HEADER_NUMBERS or numbers[2] not in (0, 1):
        raise LandFileError("The start of the land file is damaged.")
    south_deg, west_deg = unzigzag(numbers[:2]).tolist()
    position = HEADER_NUMBERS
    lines: list[Line] = []
    for _ in range(int(numbers[3])):
        if position >= len(numbers):
            raise LandFileError("The land file has fewer lines than it says.")
        first = position + 1
        position = first + 2 * int(numbers[position])
        if position > len(numbers):
            raise LandFileError("The land file ends in the middle of a line.")
        changes = unzigzag(numbers[first:position]).reshape(-1, 2)
        lines.append(np.cumsum(changes, axis=0)[:, ::-1])
    if position != len(numbers):
        raise LandFileError("The land file goes on after its last line.")
    return LandTile(south_deg, west_deg, bool(numbers[2]), lines)


def zigzag(numbers: Line) -> Line:
    """Turn 0, -1, 1, -2 into 0, 1, 2, 3, so that small steps either way stay short."""
    return np.where(numbers < 0, -2 * numbers - 1, 2 * numbers)


def unzigzag(numbers: Line) -> Line:
    return np.where(numbers % 2 == 1, -(numbers + 1) // 2, numbers // 2)


def encode_varints(numbers: Iterable[int]) -> bytes:
    encoded = bytearray()
    for number in numbers:
        rest = number
        while rest > PAYLOAD_MASK:
            encoded.append(rest & PAYLOAD_MASK | MORE_BYTES_FOLLOW)
            rest >>= PAYLOAD_BITS
        encoded.append(rest)
    return bytes(encoded)


def decode_varints(encoded: bytes) -> Line:
    octets = np.frombuffer(encoded, dtype=np.uint8).astype(np.int64)
    if not len(octets) or octets[-1] & MORE_BYTES_FOLLOW:
        raise LandFileError("The land file is cut short.")
    is_last = octets & MORE_BYTES_FOLLOW == 0
    starts = np.concatenate(([0], np.flatnonzero(is_last)[:-1] + 1))
    lengths = np.diff(starts, append=len(octets))
    place_in_number = np.arange(len(octets)) - np.repeat(starts, lengths)
    values: Line = (octets & PAYLOAD_MASK) << (PAYLOAD_BITS * place_in_number)
    return np.add.reduceat(values, starts)
