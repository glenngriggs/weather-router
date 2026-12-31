//! The coastline file and the boat file.

#![allow(clippy::unwrap_used)]

use std::io::Write;

use flate2::Compression;
use flate2::write::GzEncoder;
use weather_router_engine::boat::Boat;
use weather_router_engine::boat_file::BoatFileError;
use weather_router_engine::land::Land;
use weather_router_engine::land_file::LandFileError;
use weather_router_engine::sphere::Position;

fn packed(bytes: &[u8]) -> Vec<u8> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(bytes).unwrap();
    encoder.finish().unwrap()
}

fn at(lat_deg: f64, lon_deg: f64) -> Position {
    Position { lat_deg, lon_deg }
}

#[test]
fn a_coastline_is_read_from_its_file() {
    // The tile from 0 to 5 N and 5 W to 0, with water in its corner, and then
    // one line of 2 points: 0.00001 N 0.00064 W, then 0.00200 north.
    // Zigzag makes that 2 and 127, then 400 and 0. 400 is 3 * 128 + 16, so 2 bytes.
    let file = packed(&[b"WLND".as_slice(), &[1, 0, 9, 0, 1, 2, 2, 127, 0x90, 3, 0]].concat());
    let land = Land::from_files([file.as_slice()]).unwrap();
    assert!(land.is_crossed(at(0.001, -0.001), at(0.001, 0.0)));
    assert!(!land.is_crossed(at(0.0021, -0.001), at(0.0021, 0.0)));
    assert!(!land.is_crossed(at(0.001, -0.0006), at(0.001, 0.0)));
}

/// A signed number as LAND_FILE.md describes it.
fn varint(value: i32) -> Vec<u8> {
    let mut left = ((value << 1) ^ (value >> 31)) as u32;
    let mut bytes = Vec::new();
    while left > 0x7f {
        bytes.push(left as u8 | 0x80);
        left >>= 7;
    }
    bytes.push(left as u8);
    bytes
}

/// The tile from 0 to 5 N and 5 W to 0 with one coastline.
fn tile(corner_is_land: bool, line: &[Position]) -> Vec<u8> {
    let mut bytes = [b"WLND".as_slice(), &[1, 0, 9, corner_is_land.into(), 1, line.len() as u8]].concat();
    let mut last = [0, 0];
    for point in line {
        let next = [point.lat_deg, point.lon_deg].map(|deg| (deg * 1e5).round() as i32);
        bytes.extend((0..2).flat_map(|axis| varint(next[axis] - last[axis])));
        last = next;
    }
    packed(&bytes)
}

/// The island touches the south edge of its tile with one corner, right below the points.
#[test]
fn a_coastline_that_ends_on_the_edge_of_a_tile_is_counted_once() {
    let line = [at(0.0, -2.0), at(1.0, -3.0), at(1.0, -1.0), at(0.0, -2.0)];
    for corner_is_land in [false, true] {
        let land = Land::from_files([tile(corner_is_land, &line).as_slice()]).unwrap();
        assert_ne!(land.is_on_land(at(0.5, -2.0)), corner_is_land);
        assert_ne!(land.is_on_land(at(0.5, -2.4)), corner_is_land);
        for outside in [at(0.5, -2.6), at(0.5, -1.4), at(1.5, -2.0), at(0.1, -4.9)] {
            assert_eq!(land.is_on_land(outside), corner_is_land);
        }
    }
}

#[test]
fn a_tile_without_coast_is_land_or_water_as_a_whole() {
    let land = Land::from_files([packed(b"WLND\x01\x00\x00\x01\x00").as_slice()]).unwrap();
    assert!(land.is_on_land(at(2.0, 2.0)));
}

/// A coast that runs through two tiles is stored in both.
#[test]
fn only_the_coast_of_its_own_tile_counts_for_a_place() {
    let line = |west_deg: u8, corner_is_land: u8| {
        let ends = [-100_000, 300_000, 1_000_000, 1_250_000].map(varint).concat();
        packed(&[b"WLND".as_slice(), &[1, 0, 2 * west_deg, corner_is_land, 1, 2], &ends].concat())
    };
    let land = Land::from_files([line(0, 1).as_slice(), line(5, 0).as_slice()]).unwrap();
    for (place, is_land) in
        [(at(2.0, 2.0), true), (at(0.2, 4.8), false), (at(4.0, 6.0), true), (at(0.2, 8.0), false)]
    {
        assert_eq!(land.is_on_land(place), is_land, "{place:?}");
    }
}

#[test]
fn damaged_land_files_are_refused() {
    let read = |bytes: &[u8]| Land::from_files([bytes]).err();
    assert_eq!(read(b"not gzip"), Some(LandFileError::NotALandFile));
    assert_eq!(read(&packed(b"WIND\x01\x00")), Some(LandFileError::NotALandFile));
    assert_eq!(read(&packed(b"WLND\x02\x00")), Some(LandFileError::Version(2)));
    // It promises 4 billion lines, and then points that are not there.
    assert_eq!(read(&packed(b"WLND\x01\x00\x00\x00\xff\xff\xff\xff\x0f")), Some(LandFileError::Damaged));
    assert_eq!(read(&packed(b"WLND\x01\x00\x00\x00\x01\x02\x02")), Some(LandFileError::Damaged));
    // A latitude far north of the pole.
    assert_eq!(
        read(&packed(b"WLND\x01\x00\x00\x00\x01\x01\xff\xff\xff\x0f\x00")),
        Some(LandFileError::Damaged)
    );
}

#[test]
fn a_boat_file_needs_a_speed_for_every_angle() {
    let json = |speeds_kn: &str| {
        let row = |wind_kn| {
            format!(r#"{{"wind_kn": {wind_kn}, "angles_deg": [45, 90, 150], "speeds_kn": {speeds_kn}}}"#)
        };
        format!(r#"{{"tack_cost_s": 30, "gybe_cost_s": 40, "speeds": [{}, {}]}}"#, row(6), row(12))
    };
    let boat = Boat::from_json(&json("[5, 8, 6]")).unwrap();
    assert_eq!(boat.gybe_cost_s, 40.0);
    assert!((boat.speeds.in_wind(12.0).speed_kn(90.0) - 8.0).abs() < 0.05);
    assert!(matches!(Boat::from_json(&json("[5, 8]")), Err(BoatFileError::RowLength(_))));
}
