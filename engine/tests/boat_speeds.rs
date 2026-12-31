//! The boat speed table between its points and beyond its edges.

#![allow(clippy::unwrap_used)]

use weather_router_engine::boat::{BoatSpeeds, WindRow};

fn row(wind_kn: f64, speeds: &[(f64, f64)]) -> WindRow {
    WindRow { wind_kn, speeds: speeds.to_vec(), no_sails_deg: Vec::new() }
}

fn speeds() -> BoatSpeeds {
    let shares =
        [(45.0, 0.62), (60.0, 0.84), (90.0, 1.0), (110.0, 1.02), (135.0, 0.9), (150.0, 0.7), (180.0, 0.5)];
    let scaled =
        |wind_kn: f64, scale: f64| row(wind_kn, &shares.map(|(angle_deg, share)| (angle_deg, share * scale)));
    BoatSpeeds::new(vec![scaled(4.0, 4.0), scaled(8.0, 8.0), scaled(12.0, 11.0), scaled(16.0, 13.0)]).unwrap()
}

#[test]
fn points_of_the_table_are_kept() {
    let speeds = speeds();
    for (wind_kn, angle_deg, expected_kn) in
        [(4.0, 90.0, 4.0), (8.0, 110.0, 8.16), (12.0, 60.0, 9.24), (12.0, 135.0, 9.9), (16.0, 90.0, 13.0)]
    {
        let actual_kn = speeds.in_wind(wind_kn).speed_kn(angle_deg);
        assert!((actual_kn - expected_kn).abs() < 0.02, "{wind_kn} kn, {angle_deg} degrees: {actual_kn}");
    }
}

#[test]
fn speed_goes_down_to_zero_with_the_wind_and_stays_flat_above_the_table() {
    let speeds = speeds();
    assert!(speeds.in_wind(0.0).speed_kn(90.0).abs() < 1e-9);
    assert!((speeds.in_wind(2.0).speed_kn(90.0) - 2.0).abs() < 0.01);
    assert!((speeds.in_wind(40.0).speed_kn(90.0) - 13.0).abs() < 0.01);
}

#[test]
fn small_changes_never_make_the_speed_jump() {
    let speeds = speeds();
    for tenths_kn in 0..200 {
        let wind_kn = f64::from(tenths_kn) / 10.0;
        let (now, next) = (speeds.in_wind(wind_kn), speeds.in_wind(wind_kn + 0.1));
        for angle_deg in (50..=180).map(f64::from) {
            assert!((now.speed_kn(angle_deg) - next.speed_kn(angle_deg)).abs() < 0.2);
            assert!((now.speed_kn(angle_deg) - now.speed_kn(angle_deg - 0.1)).abs() < 0.1);
        }
    }
}

#[test]
fn a_crew_gets_its_share_of_the_speeds() {
    let slower = speeds().times(0.9).unwrap();
    assert!((slower.in_wind(12.0).speed_kn(90.0) - 9.9).abs() < 0.02);
    for share in [0.0, 0.2, 1.6, 95.0, f64::NAN] {
        let words = speeds().times(share).err().unwrap().to_string();
        assert_eq!(words, "the performance factor has to be from 0.3 to 1.5");
    }
}

/// A table that says the boat runs fast straight downwind would make gybing pointless.
#[test]
fn no_deeper_angle_beats_the_best_downwind_angle() {
    let speeds = speeds();
    for wind_kn in [4.0, 9.0, 12.0, 16.0] {
        let speeds = speeds.in_wind(wind_kn);
        let made_good_kn = |angle_deg: f64| -speeds.speed_kn(angle_deg) * angle_deg.to_radians().cos();
        let best_kn = made_good_kn(speeds.best_downwind_deg);
        let deeper = (speeds.best_downwind_deg as i32 + 1..=180).map(f64::from);
        assert!(deeper.into_iter().all(|angle_deg| made_good_kn(angle_deg) <= best_kn * 1.005));
    }
}

#[test]
fn pinching_above_the_best_upwind_angle_costs_speed_fast() {
    let speeds = speeds();
    let speeds = speeds.in_wind(12.0);
    let best_deg = speeds.best_upwind_deg;
    let made_good_kn = |angle_deg: f64| speeds.speed_kn(angle_deg) * angle_deg.to_radians().cos();
    assert!((made_good_kn(best_deg) - 4.97).abs() < 0.01);
    assert!(made_good_kn(best_deg - 5.0) < 0.8 * made_good_kn(best_deg));
    assert!(speeds.speed_kn(best_deg - 20.0).abs() < 1e-9);
}

#[test]
fn tables_that_make_no_sense_are_refused() {
    let good = || row(8.0, &[(45.0, 5.0), (90.0, 8.0), (150.0, 6.0)]);
    assert!(BoatSpeeds::new(vec![good()]).is_err());
    assert!(BoatSpeeds::new(vec![good(), good()]).is_err());
    assert!(BoatSpeeds::new(vec![good(), row(12.0, &[(45.0, 5.0), (90.0, 8.0)])]).is_err());
    assert!(BoatSpeeds::new(vec![good(), row(12.0, &[(45.0, 5.0), (90.0, -8.0), (150.0, 6.0)])]).is_err());
}
