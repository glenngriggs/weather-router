import gzip

import numpy as np
import pytest

from weather_router_map.land_file import (
    LandFileError,
    LandTile,
    decode_land_file,
    decode_varints,
    encode_land_file,
    encode_varints,
    unzigzag,
    zigzag,
)


@pytest.mark.parametrize(
    ("number", "encoded"),
    [
        (0, b"\x00"),
        (127, b"\x7f"),
        (128, b"\x80\x01"),
        (300, b"\xac\x02"),
        (2**21, b"\x80\x80\x80\x01"),
    ],
)
def test_varint_puts_the_lowest_bits_first(number: int, encoded: bytes) -> None:
    assert encode_varints([number]) == encoded
    assert decode_varints(encoded).tolist() == [number]


def test_varints_in_a_row() -> None:
    numbers = [0, 1, 127, 128, 16383, 16384, 36_000_000, 5]
    assert decode_varints(encode_varints(numbers)).tolist() == numbers


def test_zigzag_keeps_small_steps_small() -> None:
    signed = np.array([0, -1, 1, -2, 2, -18_000_000, 18_000_000])
    assert zigzag(signed).tolist() == [0, 1, 2, 3, 4, 35_999_999, 36_000_000]
    assert unzigzag(zigzag(signed)).tolist() == signed.tolist()


def test_file_bytes_match_the_format_page() -> None:
    # From 1 north, 2 west to 0 north, 1 west, in hundred thousandths of a degree.
    line = np.array([[-2, 1], [-1, 0]])
    body = gzip.decompress(encode_land_file(LandTile(40, -90, True, [line])))
    # The corner, which is land, then 1 line of 2 points: latitude 1, longitude -2, then a
    # change of -1 and of 1.
    assert body == b"WLND\x01" + bytes([80, 0xB3, 0x01, 1, 1, 2, 2, 3, 1, 2])


def test_lines_come_back_as_they_were() -> None:
    lines = [
        np.array([[-18_000_000, 9_000_000], [18_000_000, -9_000_000]]),
        np.array([[5, 5], [6, 5], [6, 6], [5, 5]]),
    ]
    decoded = decode_land_file(encode_land_file(LandTile(-90, -180, False, lines)))
    assert (decoded.south_deg, decoded.west_deg, decoded.corner_is_land) == (-90, -180, False)
    assert [line.tolist() for line in decoded.lines] == [line.tolist() for line in lines]


def test_a_tile_of_only_land_has_no_lines() -> None:
    decoded = decode_land_file(encode_land_file(LandTile(45, 60, True, [])))
    assert decoded == LandTile(45, 60, True, [])


def test_a_damaged_file_is_refused() -> None:
    body = gzip.decompress(
        encode_land_file(LandTile(0, 0, False, [np.array([[0, 0], [500, 500]])]))
    )
    for damaged in (
        b"WIND" + body[4:],
        body[:4] + b"\x02" + body[5:],
        body[:-1],
        body[:-2],
        body[:5],
    ):
        with pytest.raises(LandFileError):
            decode_land_file(gzip.compress(damaged))
