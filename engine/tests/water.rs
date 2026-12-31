//! Checks how current and waves are read from files and looked up.

#![allow(clippy::unwrap_used)]

use std::io::Write;

use flate2::Compression;
use flate2::write::GzEncoder;
use weather_router_engine::conditions::{Current, CurrentField, WaveField};
use weather_router_engine::sphere::Position;
use weather_router_engine::water_models::{BestCurrent, BestWaves};

const KN_PER_MS: f64 = 3600.0 / 1852.0;
const LAND: i16 = i16::MIN;

const MIDDLE: Position = Position { lat_deg: 48.5, lon_deg: -122.5 };

/// Two hours on a grid of 2 by 2 points one degree apart, from 48 N 123 W. Every
/// variable has a name, units and values in hundredths.
fn water_file(variables: &[(&str, &str, [i16; 8])]) -> Vec<u8> {
    let list: Vec<String> = variables
        .iter()
        .map(|(name, units, _)| {
            format!(r#"{{"name": "{name}", "units": "{units}", "scale": 0.01, "offset": 0}}"#)
        })
        .collect();
    let header = format!(
        r#"{{"model": "made up", "run_time_unix_s": 0, "model_last_time_unix_s": 3600,
        "valid_times_unix_s": [0, 3600], "wind_axes": "true_north",
        "grid": {{"kind": "lat_lon", "first_lat_deg": 48, "lat_step_deg": 1, "first_lon_deg": -123,
            "lon_step_deg": 1, "model_rows": 2, "model_columns": 2, "wraps": false,
            "crop": {{"first_row": 0, "first_column": 0, "rows": 2, "columns": 2}}}},
        "variables": [{}]}}"#,
        list.join(", ")
    );
    let mut packed = GzEncoder::new(b"WIND\x01".to_vec(), Compression::default());
    packed.write_all(&(header.len() as u32).to_le_bytes()).unwrap();
    packed.write_all(header.as_bytes()).unwrap();
    for value in variables.iter().flat_map(|(_, _, values)| values) {
        packed.write_all(&value.to_le_bytes()).unwrap();
    }
    packed.finish().unwrap()
}

fn current_file(east: [i16; 8], north: [i16; 8]) -> Vec<u8> {
    water_file(&[("current_u", "m/s", east), ("current_v", "m/s", north)])
}

fn wave_file(height: [i16; 8], east: [i16; 8], north: [i16; 8]) -> Vec<u8> {
    water_file(&[
        ("wave_height", "m", height),
        ("wave_period", "s", [600; 8]),
        ("wave_east", "m", east),
        ("wave_north", "m", north),
    ])
}

fn read_current(file: &[u8]) -> BestCurrent {
    BestCurrent::from_files([file]).unwrap()
}

fn is_close(current: Option<Current>, east_ms: f64, north_ms: f64) -> bool {
    let Some(current) = current else { return false };
    let (east, north) = (current.east_kn / KN_PER_MS, current.north_kn / KN_PER_MS);
    (east - east_ms).abs() < 1e-6 && (north - north_ms).abs() < 1e-6
}

#[test]
fn a_current_is_interpolated_in_place_and_time() {
    let field = read_current(&current_file([0, 100, 0, 100, 200, 300, 200, 300], [50; 8]));
    assert!(is_close(field.current(MIDDLE, 0.0), 0.5, 0.5));
    assert!(is_close(field.current(MIDDLE, 1800.0), 1.5, 0.5));
    assert!((field.strongest_kn() - 3.0_f64.hypot(0.5) * KN_PER_MS).abs() < 1e-6);
}

#[test]
fn points_on_land_do_not_slow_the_current() {
    let east = [LAND, 200, LAND, 200, LAND, 200, LAND, 200];
    let north = [LAND, 0, LAND, 0, LAND, 0, LAND, 0];
    let field = read_current(&current_file(east, north));
    assert!(is_close(field.current(Position { lat_deg: 48.5, lon_deg: -122.9 }, 0.0), 2.0, 0.0));
}

#[test]
fn the_current_is_not_known_outside_the_file() {
    let field = read_current(&current_file([100; 8], [100; 8]));
    let outside = Position { lat_deg: 50.0, lon_deg: -122.5 };
    assert_eq!(field.current(outside, 0.0), None);
    assert_eq!(field.current(MIDDLE, 7200.0), None);
}

#[test]
fn a_damaged_current_is_refused() {
    let one_hour_missing = [100, 100, 100, 100, LAND, LAND, LAND, LAND];
    assert!(BestCurrent::from_files([current_file(one_hour_missing, one_hour_missing).as_slice()]).is_err());
    assert!(BestCurrent::from_files([current_file([1600; 8], [0; 8]).as_slice()]).is_err());
}

#[test]
fn a_wind_file_is_not_taken_for_a_current() {
    assert!(BestCurrent::from_files([b"WIND\x01".as_slice()]).is_err());
    assert!(BestCurrent::from_files([b"LAND".as_slice()]).is_err());
}

#[test]
fn a_second_current_file_fills_what_the_first_does_not_know() {
    let near_shore = current_file([LAND, 200, LAND, LAND, LAND, 200, LAND, LAND], [0; 8]);
    let wide = current_file([50; 8], [0; 8]);
    let field = BestCurrent::from_files([near_shore.as_slice(), wide.as_slice()]).unwrap();
    assert!(is_close(field.current(Position { lat_deg: 48.0, lon_deg: -122.0 }, 0.0), 2.0, 0.0));
    assert!(is_close(field.current(Position { lat_deg: 49.0, lon_deg: -123.0 }, 0.0), 0.5, 0.0));
}

#[test]
fn high_waves_count_for_more_in_the_direction_between_two_points() {
    // 3 m of waves going east in the west, 1 m going north in the east.
    let height = [300, 100, 300, 100, 300, 100, 300, 100];
    let east = [300, 0, 300, 0, 300, 0, 300, 0];
    let north = [0, 100, 0, 100, 0, 100, 0, 100];
    let field = BestWaves::from_files([wave_file(height, east, north).as_slice()]).unwrap();
    let waves = field.waves(MIDDLE, 0.0).unwrap();
    assert!((waves.height_m - 2.0).abs() < 1e-6 && (waves.period_s - 6.0).abs() < 1e-6);
    assert!((waves.to_east / waves.to_north - 3.0).abs() < 1e-6);
    assert!((waves.to_east.hypot(waves.to_north) - 1.0).abs() < 1e-9);
    assert!(field.waves(MIDDLE, 7200.0).is_none());
}

#[test]
fn a_wave_file_in_other_units_is_refused() {
    let feet = water_file(&[
        ("wave_height", "ft", [300; 8]),
        ("wave_period", "s", [600; 8]),
        ("wave_east", "ft", [300; 8]),
        ("wave_north", "ft", [0; 8]),
    ]);
    assert!(BestWaves::from_files([feet.as_slice()]).is_err());
}
