//! Checks how a current is read from a file and looked up.

#![allow(clippy::unwrap_used)]

use std::io::Write;

use flate2::Compression;
use flate2::write::GzEncoder;
use weather_router_engine::conditions::{Current, CurrentField};
use weather_router_engine::current_model::CurrentModel;
use weather_router_engine::sphere::Position;

const KN_PER_MS: f64 = 3600.0 / 1852.0;
const LAND: i16 = i16::MIN;

/// Two hours on a grid of 2 by 2 points one degree apart, from 48 N 123 W.
fn current_file(east: [i16; 8], north: [i16; 8]) -> Vec<u8> {
    let header = r#"{"model": "made up", "run_time_unix_s": 0, "model_last_time_unix_s": 3600,
        "valid_times_unix_s": [0, 3600], "wind_axes": "true_north",
        "grid": {"kind": "lat_lon", "first_lat_deg": 48, "lat_step_deg": 1, "first_lon_deg": -123,
            "lon_step_deg": 1, "model_rows": 2, "model_columns": 2, "wraps": false,
            "crop": {"first_row": 0, "first_column": 0, "rows": 2, "columns": 2}},
        "variables": [{"name": "current_u", "units": "m/s", "scale": 0.01, "offset": 0},
            {"name": "current_v", "units": "m/s", "scale": 0.01, "offset": 0}]}"#;
    let mut packed = GzEncoder::new(b"WIND\x01".to_vec(), Compression::default());
    packed.write_all(&(header.len() as u32).to_le_bytes()).unwrap();
    packed.write_all(header.as_bytes()).unwrap();
    for value in east.into_iter().chain(north) {
        packed.write_all(&value.to_le_bytes()).unwrap();
    }
    packed.finish().unwrap()
}

fn is_close(current: Current, east_ms: f64, north_ms: f64) -> bool {
    let (east, north) = (current.east_kn / KN_PER_MS, current.north_kn / KN_PER_MS);
    (east - east_ms).abs() < 1e-6 && (north - north_ms).abs() < 1e-6
}

#[test]
fn a_current_is_interpolated_in_place_and_time() {
    let bytes = current_file([0, 100, 0, 100, 200, 300, 200, 300], [50; 8]);
    let field = CurrentModel::from_bytes(&bytes).unwrap();
    let middle = Position { lat_deg: 48.5, lon_deg: -122.5 };
    assert!(is_close(field.current(middle, 0.0), 0.5, 0.5));
    assert!(is_close(field.current(middle, 1800.0), 1.5, 0.5));
    assert!((field.strongest_kn() - 3.0_f64.hypot(0.5) * KN_PER_MS).abs() < 1e-6);
}

#[test]
fn points_on_land_do_not_slow_the_current() {
    let east = [LAND, 200, LAND, 200, LAND, 200, LAND, 200];
    let north = [LAND, 0, LAND, 0, LAND, 0, LAND, 0];
    let field = CurrentModel::from_bytes(&current_file(east, north)).unwrap();
    assert!(is_close(field.current(Position { lat_deg: 48.5, lon_deg: -122.9 }, 0.0), 2.0, 0.0));
}

#[test]
fn there_is_no_current_outside_the_file() {
    let field = CurrentModel::from_bytes(&current_file([100; 8], [100; 8])).unwrap();
    let inside = Position { lat_deg: 48.5, lon_deg: -122.5 };
    let outside = Position { lat_deg: 50.0, lon_deg: -122.5 };
    assert_eq!(field.current(outside, 0.0), Current::default());
    assert_eq!(field.current(inside, 7200.0), Current::default());
}

#[test]
fn a_damaged_current_is_refused() {
    let one_hour_missing = [100, 100, 100, 100, LAND, LAND, LAND, LAND];
    assert!(CurrentModel::from_bytes(&current_file(one_hour_missing, one_hour_missing)).is_err());
    assert!(CurrentModel::from_bytes(&current_file([1600; 8], [0; 8])).is_err());
}

#[test]
fn a_wind_file_is_not_taken_for_a_current() {
    assert!(CurrentModel::from_bytes(b"WIND\x01").is_err());
    assert!(CurrentModel::from_bytes(b"LAND").is_err());
}
