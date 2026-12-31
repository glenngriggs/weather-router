//! The ways a router usually gets the wind wrong, one test for each.

#![allow(clippy::unwrap_used)]

use std::io::Write;

use flate2::{Compression, write::GzEncoder};
use serde_json::{Value, json};
use weather_router_engine::best_wind::BestWind;
use weather_router_engine::sphere::Position;
use weather_router_engine::wind::Wind;
use weather_router_engine::wind_model::WindModel;

const HOUR_S: i64 = 3600;
const KN_PER_MS: f64 = 3600.0 / 1852.0;

fn at(lat_deg: f64, lon_deg: f64) -> Position {
    Position { lat_deg, lon_deg }
}

/// Packs a file the way the writers do. Values are in m/s, NaN is missing.
fn pack(model: &str, axes: &str, grid: Value, hours: &[i64], variables: &[(&str, Vec<f64>)]) -> Vec<u8> {
    pack_raw(1, &header(model, axes, grid, hours, variables), variables)
}

fn header(model: &str, axes: &str, grid: Value, hours: &[i64], variables: &[(&str, Vec<f64>)]) -> Value {
    let described: Vec<Value> = variables
        .iter()
        .map(|(name, _)| json!({"name": name, "units": "m/s", "scale": 0.001, "offset": 0}))
        .collect();
    let times: Vec<i64> = hours.iter().map(|hour| hour * HOUR_S).collect();
    json!({
        "model": model, "source": "test", "run_time_unix_s": 0, "model_last_time_unix_s": times.last(),
        "wind_axes": axes, "grid": grid, "valid_times_unix_s": times, "variables": described,
    })
}

fn pack_raw(version: u8, header: &Value, variables: &[(&str, Vec<f64>)]) -> Vec<u8> {
    let header = header.to_string();
    let mut content = (header.len() as u32).to_le_bytes().to_vec();
    content.extend(header.as_bytes());
    for value in variables.iter().flat_map(|(_, values)| values) {
        let packed = if value.is_nan() { i16::MIN } else { (value * 1000.0).round() as i16 };
        content.extend(packed.to_le_bytes());
    }
    let mut gzip = GzEncoder::new(Vec::new(), Compression::fast());
    gzip.write_all(&content).unwrap();
    [b"WIND".as_slice(), &[version], &gzip.finish().unwrap()].concat()
}

/// A plain grid with one degree steps whose lower left corner is given.
fn square(lat_deg: f64, lon_deg: f64, rows: usize, columns: usize) -> Value {
    json!({"kind": "lat_lon", "first_lat_deg": lat_deg, "lat_step_deg": 1, "first_lon_deg": lon_deg,
           "lon_step_deg": 1, "model_rows": rows, "model_columns": columns, "wraps": false,
           "crop": {"first_row": 0, "first_column": 0, "rows": rows, "columns": columns}})
}

/// East and north parts of wind that comes from a direction.
fn blowing(speed_ms: f64, from_deg: f64) -> (f64, f64) {
    let (sin, cos) = from_deg.to_radians().sin_cos();
    (-speed_ms * sin, -speed_ms * cos)
}

/// The same wind everywhere at each hour, on a grid 10 degrees across.
fn even_wind(model: &str, hours: &[(i64, f64, f64)]) -> WindModel {
    let nodes = 11 * 11;
    let (mut u, mut v) = (Vec::new(), Vec::new());
    for &(_, speed_ms, from_deg) in hours {
        let (east, north) = blowing(speed_ms, from_deg);
        u.extend(vec![east; nodes]);
        v.extend(vec![north; nodes]);
    }
    let times: Vec<i64> = hours.iter().map(|hour| hour.0).collect();
    let grid = square(40.0, -80.0, 11, 11);
    WindModel::from_bytes(&pack(model, "true_north", grid, &times, &[("wind_u", u), ("wind_v", v)])).unwrap()
}

fn assert_wind(wind: Wind, speed_ms: f64, from_deg: f64, tolerance_deg: f64) {
    let speed_error_kn = wind.speed_kn - speed_ms * KN_PER_MS;
    assert!(speed_error_kn.abs() < 0.02, "speed {} kn, wanted {}", wind.speed_kn, speed_ms * KN_PER_MS);
    let turn = (wind.from_deg - from_deg + 180.0).rem_euclid(360.0) - 180.0;
    assert!(turn.abs() < tolerance_deg, "from {}, wanted {from_deg}", wind.from_deg);
}

#[test]
fn direction_is_where_the_wind_comes_from() {
    for from_deg in [0.0, 45.0, 90.0, 220.0, 359.0] {
        let wind = even_wind("ECMWF", &[(0, 7.0, from_deg), (1, 7.0, from_deg)]);
        assert_wind(wind.sample(at(45.0, -75.0), 1800.0).unwrap(), 7.0, from_deg, 0.05);
    }
}

/// Raw NOAA values from the HRRR run of 2026-12-30 12 UTC, hour 12. The true
/// directions were worked out with pyproj and match Open-Meteo's own API.
#[test]
fn hrrr_wind_is_turned_to_true_north() {
    let known = [
        (724, 1683, 40.4892, -69.2713, 11.500, -1.729, 296.12),
        (603, 166, 37.7541, -122.8342, 11.875, 2.333, 243.11),
        (700, 1185, 42.6673, -87.0185, 3.062, 2.896, 233.12),
        (110, 1497, 25.7490, -79.9049, -5.250, -7.979, 44.30),
    ];
    for (row, column, lat_deg, lon_deg, u, v, from_deg) in known {
        let grid = hrrr_crop(row - 1, column - 1, 3, 3);
        let variables = [("wind_u", vec![u; 9]), ("wind_v", vec![v; 9])];
        let model = WindModel::from_bytes(&pack("HRRR", "grid", grid, &[0], &variables)).unwrap();
        assert_wind(model.sample(at(lat_deg, lon_deg), 0.0).unwrap(), f64::hypot(u, v), from_deg, 0.03);
    }
}

fn hrrr_crop(first_row: usize, first_column: usize, rows: usize, columns: usize) -> Value {
    json!({"kind": "lambert", "earth_radius_m": 6371229, "tangent_lat_deg": 38.5, "central_lon_deg": -97.5,
           "first_lat_deg": 21.138123, "first_lon_deg": -122.719528, "step_m": 3000,
           "model_rows": 1059, "model_columns": 1799,
           "crop": {"first_row": first_row, "first_column": first_column, "rows": rows, "columns": columns}})
}

/// Row, column, latitude, longitude, u, v and the true direction the wind comes from.
const RRFS_13_KM_POINTS: [(usize, usize, f64, f64, f64, f64, f64); 3] = [
    (264, 735, 43.2332, -87.3311, 3.515, -2.327, 324.52),
    (293, 757, 45.2118, -82.5882, 0.508, -4.51, 18.18),
    (275, 736, 44.3043, -86.594, 4.376, -1.678, 312.52),
];

/// Raw values from NOAA's 13 km RRFS file, decoded with ecCodes. The direction was
/// worked out from the bearing to the grid's north pole at 35 N, 67 E.
#[test]
fn rrfs_13_km_wind_is_turned_to_true_north() {
    for (row, column, lat_deg, lon_deg, u, v, from_deg) in RRFS_13_KM_POINTS {
        let grid = json!({"kind": "rotated_lat_lon", "south_pole_lat_deg": -35, "south_pole_lon_deg": 247,
            "first_lat_deg": -36.9303, "lat_step_deg": 0.1083, "first_lon_deg": 299, "lon_step_deg": 0.1083,
            "model_rows": 683, "model_columns": 1127,
            "crop": {"first_row": row - 1, "first_column": column - 1, "rows": 3, "columns": 3}});
        let mut wind_u = vec![0.0; 9];
        let mut wind_v = vec![0.0; 9];
        (wind_u[4], wind_v[4]) = (u, v);
        let variables = [("wind_u", wind_u), ("wind_v", wind_v)];
        let model = WindModel::from_bytes(&pack("RRFS 13 km", "grid", grid, &[0], &variables)).unwrap();
        assert_wind(model.sample(at(lat_deg, lon_deg), 0.0).unwrap(), f64::hypot(u, v), from_deg, 0.05);
    }
}

/// Marks one grid point with wind, so that a sample shows where the engine puts it.
#[test]
fn hrrr_points_are_where_noaa_says() {
    let mut u = vec![0.0; 9];
    u[4] = 10.0;
    let variables = [("wind_u", u), ("wind_v", vec![0.0; 9])];
    let bytes = pack("HRRR", "true_north", hrrr_crop(723, 1682, 3, 3), &[0], &variables);
    let wind = WindModel::from_bytes(&bytes).unwrap().sample(at(40.4892, -69.2713), 0.0).unwrap();
    assert!((wind.speed_kn - 10.0 * KN_PER_MS).abs() < 0.1, "{wind:?}");
}

#[test]
fn speed_does_not_drop_between_opposite_winds() {
    let wind = even_wind("ECMWF", &[(0, 8.0, 180.0), (2, 8.0, 300.0)]);
    assert_wind(wind.sample(at(45.0, -75.0), 3600.0).unwrap(), 8.0, 240.0, 0.05);
}

#[test]
fn direction_turns_the_short_way_through_north() {
    let wind = even_wind("ECMWF", &[(0, 8.0, 350.0), (2, 8.0, 20.0)]);
    assert_wind(wind.sample(at(45.0, -75.0), 3600.0).unwrap(), 8.0, 5.0, 0.05);
}

#[test]
fn best_wind_fades_over_the_last_six_hours_of_a_model() {
    let best = BestWind::new(vec![
        even_wind("HRRR", &[(0, 5.0, 350.0), (48, 5.0, 350.0)]),
        even_wind("ECMWF", &[(0, 9.0, 10.0), (90, 9.0, 10.0)]),
    ]);
    let hour = |hours: f64| best.sample(at(45.0, -75.0), hours * 3600.0).unwrap();
    assert_wind(hour(41.9), 5.0, 350.0, 0.05);
    assert_wind(hour(45.0), 7.0, 0.0, 0.05);
    assert_wind(hour(48.0), 9.0, 10.0, 0.05);
    assert_wind(hour(60.0), 9.0, 10.0, 0.05);
}

/// The end of the file is not the end of the model run.
#[test]
fn best_wind_does_not_fade_at_the_end_of_a_short_file() {
    let grid = square(40.0, -80.0, 11, 11);
    let variables = [("wind_u", vec![0.0; 242]), ("wind_v", vec![-5.0; 242])];
    let mut header = header("HRRR", "true_north", grid, &[0, 24], &variables);
    header["model_last_time_unix_s"] = json!(48 * HOUR_S);
    let hrrr = WindModel::from_bytes(&pack_raw(1, &header, &variables)).unwrap();
    let best = BestWind::new(vec![hrrr, even_wind("ECMWF", &[(0, 9.0, 0.0), (90, 9.0, 0.0)])]);
    let last_hour = best.sample(at(45.0, -75.0), (24 * HOUR_S) as f64).unwrap();
    assert_wind(last_hour, 5.0, 0.0, 0.05);
}

#[test]
fn best_wind_fades_over_thirty_miles_at_the_edge_of_a_model() {
    let small = square(43.0, -78.0, 3, 5);
    let variables = [("wind_u", vec![0.0; 30]), ("wind_v", vec![-5.0; 30])];
    let hrrr = WindModel::from_bytes(&pack("HRRR", "true_north", small, &[0, 48], &variables)).unwrap();
    let best = BestWind::new(vec![hrrr, even_wind("ECMWF", &[(0, 9.0, 0.0), (90, 9.0, 0.0)])]);
    let north_of_edge = |miles: f64| best.sample(at(43.0 + miles / 60.0, -76.0), 0.0).unwrap();
    assert_wind(north_of_edge(31.0), 5.0, 0.0, 0.05);
    assert_wind(north_of_edge(15.0), 7.0, 0.0, 0.05);
    assert_wind(north_of_edge(-1.0), 9.0, 0.0, 0.05);
}

/// The edge of the crop is not the edge of the model.
#[test]
fn best_wind_does_not_fade_at_the_edge_of_the_crop() {
    let mut grid = square(0.0, -90.0, 90, 90);
    grid["crop"] = json!({"first_row": 43, "first_column": 12, "rows": 3, "columns": 5});
    let variables = [("wind_u", vec![0.0; 30]), ("wind_v", vec![-5.0; 30])];
    let hrrr = WindModel::from_bytes(&pack("HRRR", "true_north", grid, &[0, 48], &variables)).unwrap();
    let best = BestWind::new(vec![hrrr, even_wind("ECMWF", &[(0, 9.0, 0.0), (90, 9.0, 0.0)])]);
    assert_wind(best.sample(at(43.01, -76.0), 0.0).unwrap(), 5.0, 0.0, 0.05);
}

/// RRFS has empty corners. Near them it has to hand over like at any edge, no
/// matter on which side they are.
#[test]
fn best_wind_fades_toward_missing_values() {
    let hole_in_row = |row: usize| {
        let mut v = [-5.0; 25];
        v[row * 5..][..5].fill(f64::NAN);
        let v = v.repeat(2);
        let u = v.iter().map(|v| v * 0.0).collect();
        let grid = square(43.0, -78.0, 5, 5);
        let bytes = pack("RRFS", "true_north", grid, &[0, 48], &[("wind_u", u), ("wind_v", v)]);
        let rrfs = WindModel::from_bytes(&bytes).unwrap();
        BestWind::new(vec![rrfs, even_wind("ECMWF", &[(0, 9.0, 0.0), (90, 9.0, 0.0)])])
    };
    for (hole_row, beside_hole, away_from_hole) in [(0, 43.5, 45.0), (4, 46.5, 45.0)] {
        let best = hole_in_row(hole_row);
        assert_wind(best.sample(at(beside_hole, -76.0), 0.0).unwrap(), 9.0, 0.0, 0.05);
        assert_wind(best.sample(at(away_from_hole, -76.0), 0.0).unwrap(), 5.0, 0.0, 0.05);
    }
}

#[test]
fn gust_is_the_larger_of_the_two_hours_and_never_touches_speed() {
    let nodes = 121;
    let gust: Vec<f64> = [f64::NAN, 12.0, 9.0].iter().flat_map(|&gust| vec![gust; nodes]).collect();
    let variables = [("wind_u", vec![0.0; 3 * nodes]), ("wind_v", vec![-5.0; 3 * nodes]), ("gust", gust)];
    let bytes = pack("ECMWF", "true_north", square(40.0, -80.0, 11, 11), &[0, 1, 2], &variables);
    let model = WindModel::from_bytes(&bytes).unwrap();
    let gust_kn = |hours: f64| {
        let wind = model.sample(at(45.0, -75.0), hours * 3600.0).unwrap();
        assert_wind(wind, 5.0, 0.0, 0.05);
        wind.gust_kn
    };
    assert_eq!(gust_kn(0.0), None);
    for hours in [0.5, 1.0, 1.9] {
        assert!((gust_kn(hours).unwrap() - 12.0 * KN_PER_MS).abs() < 0.01);
    }
    assert!((gust_kn(2.0).unwrap() - 9.0 * KN_PER_MS).abs() < 0.01);
}

/// Wind strength is set to the distance east of the first column, so a jump
/// anywhere across the date line would show.
#[test]
fn wind_is_smooth_across_the_date_line() {
    let whole_world = json!({"kind": "lat_lon", "first_lat_deg": 90, "lat_step_deg": -1, "first_lon_deg": -180,
        "lon_step_deg": 1, "model_rows": 181, "model_columns": 360, "wraps": true,
        "crop": {"first_row": 104, "first_column": 355, "rows": 5, "columns": 11}});
    let v: Vec<f64> = (0..5).flat_map(|_| (1..=11).map(|column| -f64::from(column))).collect();
    let bytes = pack("GFS", "true_north", whole_world, &[0], &[("wind_u", vec![0.0; 55]), ("wind_v", v)]);
    let model = WindModel::from_bytes(&bytes).unwrap();
    for (lon_deg, speed_ms) in
        [(175.0, 1.0), (179.5, 5.5), (180.0, 6.0), (-180.0, 6.0), (-179.5, 6.5), (-175.0, 11.0)]
    {
        assert_wind(model.sample(at(-16.5, lon_deg), 0.0).unwrap(), speed_ms, 0.0, 0.05);
    }
    assert!(model.sample(at(-16.5, 174.0), 0.0).is_none());
}

#[test]
fn a_crop_around_the_whole_earth_has_no_gap() {
    let grid = json!({"kind": "lat_lon", "first_lat_deg": 0, "lat_step_deg": 1, "first_lon_deg": -180,
        "lon_step_deg": 1, "model_rows": 2, "model_columns": 360, "wraps": true,
        "crop": {"first_row": 0, "first_column": 0, "rows": 2, "columns": 360}});
    let v: Vec<f64> = (0..720).map(|node| if node % 360 < 180 { -4.0 } else { -6.0 }).collect();
    let bytes = pack("ECMWF", "true_north", grid, &[0], &[("wind_u", vec![0.0; 720]), ("wind_v", v)]);
    let model = WindModel::from_bytes(&bytes).unwrap();
    for (lon_deg, speed_ms) in [(179.0, 6.0), (179.5, 5.0), (180.0, 4.0), (-179.5, 4.0)] {
        assert_wind(model.sample(at(0.5, lon_deg), 0.0).unwrap(), speed_ms, 0.0, 0.05);
    }
}

/// Row 640 has 20 + 4 * 640 = 2580 points and row 641 has 2584. Both crops run
/// past their last point, so longitude 0 is in the middle.
#[test]
fn ecmwf_rows_with_different_lengths_line_up() {
    let grid = json!({"kind": "reduced_gaussian", "n": 1280, "first_row": 640,
        "row_crops": [{"first_point": 2578, "points": 4}, {"first_point": 2582, "points": 4}]});
    let v = vec![-1.0, -2.0, -3.0, -4.0, -5.0, -6.0, -7.0, -8.0];
    let bytes = pack("ECMWF", "true_north", grid, &[0], &[("wind_u", vec![0.0; 8]), ("wind_v", v)]);
    let model = WindModel::from_bytes(&bytes).unwrap();
    let row_step_deg = 180.0 / 2560.5;
    let (upper_lat, lower_lat) = (639.5 * row_step_deg, 638.5 * row_step_deg);
    let (upper_step, lower_step) = (360.0 / 2580.0, 360.0 / 2584.0);
    let cases = [
        (upper_lat, -1.5 * upper_step, 1.5),
        (upper_lat, -0.5 * upper_step, 2.5),
        (upper_lat, 0.5 * upper_step, 3.5),
        (lower_lat, -lower_step, 6.0),
        (lower_lat, 0.5 * lower_step, 7.5),
        ((upper_lat + lower_lat) / 2.0, 0.0, 5.0),
    ];
    for (lat_deg, lon_deg, speed_ms) in cases {
        assert_wind(model.sample(at(lat_deg, lon_deg), 0.0).unwrap(), speed_ms, 0.0, 0.05);
    }
}

#[test]
fn bad_files_are_refused_with_a_reason() {
    let grid = square(40.0, -80.0, 2, 2);
    let values = |count: usize| vec![("wind_u", vec![0.0; count]), ("wind_v", vec![0.0; count])];
    let good = pack("GFS", "true_north", grid.clone(), &[0], &values(4));
    assert!(WindModel::from_bytes(&good).is_ok());
    let reason = |bytes: &[u8]| WindModel::from_bytes(bytes).err().unwrap().to_string();

    assert!(reason(b"GRIB").contains("not a weather file"));
    let mut newer = good.clone();
    newer[4] = 2;
    assert!(reason(&newer).contains("version 2"));
    assert!(reason(&good[..good.len() / 2]).contains("damaged"));
    assert!(reason(&pack("GFS", "true_north", grid.clone(), &[0], &values(3))).contains("number of values"));
    assert!(reason(&pack("GFS", "true_north", grid.clone(), &[1, 1], &values(8))).contains("do not rise"));
    let no_v = [("wind_u", vec![0.0; 4])];
    assert!(reason(&pack("GFS", "true_north", grid.clone(), &[0], &no_v)).contains("no wind_v"));

    let changed = |place: &str, value: Value| {
        let mut header = header("GFS", "true_north", grid.clone(), &[0], &values(4));
        *header.pointer_mut(place).unwrap() = value;
        reason(&pack_raw(1, &header, &values(4)))
    };
    assert!(changed("/variables/0/units", json!("knots")).contains("knots"));
    assert!(changed("/variables/0/scale", json!(0)).contains("scale"));
    assert!(changed("/variables/0/offset", json!(1e6)).contains("1000000 m/s"));
    assert!(changed("/model_last_time_unix_s", json!(-1)).contains("end of its own model run"));
    assert!(changed("/grid/lon_step_deg", json!(-1)).contains("map settings"));
    assert!(changed("/grid/crop/rows", json!(1)).contains("at least 2 rows"));
    let huge = json!(1_u64 << 32);
    for field in
        ["model_rows", "model_columns", "crop/first_row", "crop/first_column", "crop/rows", "crop/columns"]
    {
        assert!(changed(&format!("/grid/{field}"), huge.clone()).contains("damaged"));
    }
}

/// Losing one hour must not make the wind jump to another model without a word.
#[test]
fn wind_missing_for_part_of_the_time_is_refused() {
    let whole = vec![1.0; 8];
    let mut part = whole.clone();
    part[5] = f64::NAN;
    for (u, v) in [(&part, &part), (&part, &whole), (&whole, &part)] {
        let variables = [("wind_u", u.clone()), ("wind_v", v.clone())];
        let bytes = pack("HRRR", "true_north", square(40.0, -80.0, 2, 2), &[0, 1], &variables);
        let error = WindModel::from_bytes(&bytes).err().unwrap();
        assert!(error.to_string().contains("missing for part of the time"), "{error}");
    }
}

/// NOAA rounds the corner of its grids, so a point on the last row can come out
/// a few millionths of a cell past it.
#[test]
fn a_rounded_position_on_the_last_row_still_has_wind() {
    let model = even_wind("RRFS 13 km", &[(0, 5.0, 0.0)]);
    assert_wind(model.sample(at(50.00003, -75.0), 0.0).unwrap(), 5.0, 0.0, 0.05);
    assert_wind(model.sample(at(39.99997, -80.00002), 0.0).unwrap(), 5.0, 0.0, 0.05);
    assert!(model.sample(at(50.01, -75.0), 0.0).is_none());
}

#[test]
fn there_is_no_wind_outside_the_forecast() {
    let model = even_wind("ECMWF", &[(1, 5.0, 0.0), (2, 5.0, 0.0)]);
    assert!(model.sample(at(45.0, -75.0), 0.0).is_none());
    assert!(model.sample(at(45.0, -75.0), 7201.0).is_none());
    assert!(model.sample(at(39.9, -75.0), 3600.0).is_none());
    assert!(model.sample(at(45.0, -75.0), 7200.0).is_some());
}
