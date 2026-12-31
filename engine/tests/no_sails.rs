//! In a gale no sails fit some angles to the wind. The boat then has to go around those headings.

#![allow(clippy::unwrap_used)]

mod made_up;

use made_up::{HOUR_S, MadeUpWind, SteadyCurrent, assert_close, miles, passage};
use weather_router_engine::band::Band;
use weather_router_engine::boat::{Boat, BoatSpeedError, BoatSpeeds, Motoring, WindRow};
use weather_router_engine::boat_file::BoatFileError;
use weather_router_engine::conditions::{Current, WindField};
use weather_router_engine::land::Land;
use weather_router_engine::plan::{Plan, plan};
use weather_router_engine::reach::reach_area;
use weather_router_engine::route::{Effort, Passage, find_route};
use weather_router_engine::simulator::SailedPoint;
use weather_router_engine::sphere::{Position, distance_nm, initial_bearing_deg, normalize_lon_deg};

const NO_SAILS_DEG: (f64, f64) = (60.0, 120.0);
const GALE_KN: f64 = 32.0;
/// How far the boat gets on the beam in a gale if it goes at 60 degrees for a while, at 8 knots, and
/// then at 120 degrees, at 10 knots. After 5 hours of the first and 4 of the second it is as far
/// downwind as upwind, and it has made 80 sin(60) miles.
const ON_THE_BEAM_KN: f64 = 80.0 * 0.866_025 / 9.0;

fn row(wind_kn: f64, no_sails_deg: &[(f64, f64)]) -> WindRow {
    let speeds = vec![(50.0, 6.0), (60.0, 8.0), (120.0, 10.0), (150.0, 9.0), (180.0, 7.0)];
    WindRow { wind_kn, speeds, no_sails_deg: no_sails_deg.to_vec() }
}

fn boat() -> Boat {
    let speeds = BoatSpeeds::new(vec![row(10.0, &[]), row(30.0, &[NO_SAILS_DEG])]).unwrap();
    Boat { speeds, tack_cost_s: 30.0, gybe_cost_s: 30.0, ..made_up::boat() }
}

/// 20 miles north with the wind from the west.
fn north<'a>(boat: &'a Boat, wind: &'a dyn WindField, land: &'a Land) -> Passage<'a> {
    passage(boat, wind, land, miles(0.0, 0.0), miles(20.0, 0.0))
}

fn has_no_sails(point: &SailedPoint) -> bool {
    let angle_deg = point.wind_angle_deg();
    !point.is_motoring && angle_deg > NO_SAILS_DEG.0 + 1e-6 && angle_deg < NO_SAILS_DEG.1 - 1e-6
}

fn check_no_gap(plan: &Plan) {
    // The last point only repeats the one before it at the finish.
    let points = &plan.sailed.points;
    let wrong =
        points[..points.len() - 1].iter().find(|point| point.wind.speed_kn >= 30.0 && has_no_sails(point));
    assert!(wrong.is_none(), "{wrong:?}");
    assert!(plan.sailed.without_sails().is_none());
}

#[test]
fn a_boat_in_a_gale_goes_closer_to_the_wind_and_further_from_it() {
    let (boat, water) = (boat(), Land::default());
    let wind = MadeUpWind(|_, _| (GALE_KN, 270.0));
    let band = Band::around(&[miles(0.0, 0.0), miles(20.0, 0.0)], 3.0).unwrap();
    for effort in [Effort::Full, Effort::Quick] {
        for band in [None, Some(&band)] {
            let plan = plan(&Passage { band, ..north(&boat, &wind, &water) }, effort).unwrap();
            check_no_gap(&plan);
            let expected_s = 20.0 / ON_THE_BEAM_KN * HOUR_S;
            assert_close(plan.route.duration_s(), expected_s, 0.01);
            assert_close(plan.sailed.duration_s(), expected_s, 0.01);
        }
    }
}

/// The edges of this gap, 64 and 116 degrees, are where the boat is fastest by far. At 64 degrees it
/// makes 9 knots and at 116 degrees 9 as well, so both take it along the beam at 9 sin(64) knots.
#[test]
fn a_boat_sails_right_at_the_edge_of_a_gap() {
    let speeds = vec![(50.0, 4.0), (64.0, 9.0), (116.0, 9.0), (130.0, 4.0), (180.0, 3.0)];
    let gale = WindRow { wind_kn: 30.0, speeds, no_sails_deg: vec![(64.0, 116.0)] };
    let boat = Boat { speeds: BoatSpeeds::new(vec![row(10.0, &[]), gale]).unwrap(), ..boat() };
    let (wind, water) = (MadeUpWind(|_, _| (GALE_KN, 270.0)), Land::default());
    let route = find_route(&north(&boat, &wind, &water)).unwrap();
    assert_close(route.duration_s(), 20.0 / (9.0 * 64_f64.to_radians().sin()) * HOUR_S, 0.01);
}

/// The gale is only in the last 0.01 miles, so half of the last leg is not in it yet. That leg may not
/// end in it on the beam all the same. The lighter wind at the start changes where the last leg starts.
#[test]
fn the_last_leg_into_a_gale_keeps_out_of_the_gap() {
    let (boat, water) = (boat(), Land::default());
    for light_nm in [1.0, 2.0, 3.0, 4.0] {
        let wind = MadeUpWind(|place: Position, _| {
            let north_nm = place.lat_deg * 60.0;
            let wind_kn = if north_nm < light_nm { 5.0 } else { 20.0 };
            (if north_nm > 299.99 { GALE_KN } else { wind_kn }, 270.0)
        });
        let passage = passage(&boat, &wind, &water, miles(0.0, 0.0), miles(300.0, 0.0));
        let route = find_route(&passage).unwrap();
        let [from, to] = route.points.last_chunk().unwrap();
        let angle_deg = normalize_lon_deg(initial_bearing_deg(from.position, to.position) - 270.0).abs();
        assert!(angle_deg < NO_SAILS_DEG.0 + 0.1 || angle_deg > NO_SAILS_DEG.1 - 0.1, "{angle_deg}");
    }
}

/// The line of the table at or just below the wind counts, so it is only about one more knot.
#[test]
fn just_below_the_gale_the_boat_sails_straight() {
    let (boat, water) = (boat(), Land::default());
    let wind = MadeUpWind(|_, _| (29.9, 270.0));
    let sailed = plan(&north(&boat, &wind, &water), Effort::Full).unwrap().sailed;
    assert!(sailed.points.iter().any(has_no_sails));
    // Nothing is wrong with that.
    assert!(sailed.without_sails().is_none());
}

#[test]
fn a_current_does_not_push_the_boat_into_the_gap() {
    let (boat, water) = (boat(), Land::default());
    let wind = MadeUpWind(|_, _| (GALE_KN, 270.0));
    for (east_kn, north_kn) in [(1.5, 0.0), (-1.5, 1.0)] {
        let current = SteadyCurrent(Current { east_kn, north_kn });
        let passage = Passage { current: Some(&current), ..north(&boat, &wind, &water) };
        let plan = plan(&passage, Effort::Full).unwrap();
        check_no_gap(&plan);
        assert_close(plan.sailed.duration_s(), plan.route.duration_s(), 0.01);
    }
}

/// The gale comes when the boat is on its way.
#[test]
fn a_rising_wind_turns_the_boat() {
    let (boat, water) = (boat(), Land::default());
    let wind = MadeUpWind(|_, time_s: f64| (20.0 + 12.0 * (time_s / HOUR_S).min(1.0), 270.0));
    for effort in [Effort::Full, Effort::Quick] {
        check_no_gap(&plan(&north(&boat, &wind, &water), effort).unwrap());
    }
}

/// The engine runs with no sails up, so it can go straight. If it does not have to run, the boat
/// follows the same rule as without it.
#[test]
fn the_engine_needs_no_sails() {
    let water = Land::default();
    let wind = MadeUpWind(|_, _| (GALE_KN, 270.0));
    let duration_s = |below_kn: f64| {
        let boat = Boat { motoring: Some(Motoring { below_kn, speed_kn: 12.0 }), ..boat() };
        let plan = plan(&north(&boat, &wind, &water), Effort::Full).unwrap();
        check_no_gap(&plan);
        plan.sailed.duration_s()
    };
    assert_close(duration_s(12.0), 20.0 / 12.0 * HOUR_S, 0.005);
    assert_close(duration_s(3.0), 20.0 / ON_THE_BEAM_KN * HOUR_S, 0.01);
}

/// In a canal of 0.03 miles there is no room to go up and down.
#[test]
fn a_boat_without_another_way_says_where_the_wind_was_too_strong() {
    let boat = boat();
    // Closed at its south end, or the boat would go around.
    let corners = [
        (-1.0, -1.0),
        (19.0, -1.0),
        (19.0, -0.015),
        (-0.5, -0.015),
        (-0.5, 0.015),
        (19.0, 0.015),
        (19.0, 1.0),
        (-1.0, 1.0),
    ];
    let canal = Land::new(vec![corners.map(|(north_nm, east_nm)| miles(north_nm, east_nm)).to_vec()]);
    let wind = MadeUpWind(|place: Position, _| {
        let north_nm = place.lat_deg * 60.0;
        (if north_nm < 5.0 { 20.0 } else { GALE_KN + 0.2 * (north_nm - 5.0) }, 270.0)
    });
    for effort in [Effort::Full, Effort::Quick] {
        let plan = plan(&north(&boat, &wind, &canal), effort).unwrap();
        assert!(plan.touches.is_empty());
        let without = plan.sailed.without_sails().unwrap();
        // It starts where the gale does. The worst is at the end of the canal or a little later.
        let first = plan.sailed.points.iter().find(|point| point.time_unix_s >= without.first_time_unix_s);
        assert!((4.9..5.2).contains(&(first.unwrap().position.lat_deg * 60.0)));
        assert!((18.5..20.1).contains(&(without.position.lat_deg * 60.0)), "{without:?}");
        assert!((GALE_KN + 2.6..GALE_KN + 3.1).contains(&without.wind_kn));
        assert!(without.time_unix_s > without.first_time_unix_s);
    }
}

/// A current sets the boat ashore in a strip without wind, with the sails for a gale or without them.
/// After that it has room to keep off the headings for which it has none.
#[test]
fn a_boat_that_touches_land_anyway_keeps_out_of_the_gap() {
    let (boat, current) = (boat(), SteadyCurrent(Current { east_kn: 0.0, north_kn: -2.0 }));
    let coast = |south_nm, north_nm| {
        let corners = [(south_nm, -10.0), (north_nm, -10.0), (north_nm, 22.0), (south_nm, 22.0)];
        corners.map(|(north_nm, east_nm)| miles(north_nm, east_nm)).to_vec()
    };
    let channel = Land::new(vec![coast(-5.0, -0.1), coast(0.1, 5.0)]);
    let wind = MadeUpWind(|place: Position, _| {
        let east_nm = place.lon_deg * 60.0;
        let is_calm = (20.0..20.4).contains(&east_nm);
        (
            if is_calm {
                0.0
            } else if east_nm < 30.0 {
                12.0
            } else {
                GALE_KN
            },
            0.0,
        )
    });
    let passage = passage(&boat, &wind, &channel, miles(0.0, 0.0), miles(0.0, 50.0));
    let plan = plan(&Passage { current: Some(&current), ..passage }, Effort::Quick).unwrap();
    assert!(!plan.touches.is_empty());
    check_no_gap(&plan);
}

/// In 2 hours the boat gets less far along the beam and back than 8 knots there would allow.
#[test]
fn the_reach_area_keeps_out_of_the_gap() {
    let (boat, water) = (boat(), Land::default());
    let wind = MadeUpWind(|_, _| (GALE_KN, 270.0));
    let start = miles(0.0, 0.0);
    let passage = passage(&boat, &wind, &water, start, start);
    let cells = reach_area(&passage, 2.0 * HOUR_S).unwrap().cells;
    let on_the_beam = cells.iter().filter(|cell| cell.middle.lon_deg.abs() * 60.0 < 0.3);
    let furthest_nm = on_the_beam.map(|cell| distance_nm(start, cell.middle)).fold(0.0, f64::max);
    assert!((ON_THE_BEAM_KN - 0.5..ON_THE_BEAM_KN + 0.1).contains(&furthest_nm), "{furthest_nm}");
}

#[test]
fn a_gap_lies_between_two_neighbors_of_the_table() {
    let speeds = |no_sails_deg: &[(f64, f64)]| BoatSpeeds::new(vec![row(10.0, &[]), row(30.0, no_sails_deg)]);
    assert!(speeds(&[(60.0, 120.0), (150.0, 180.0)]).is_ok());
    for wrong in [(60.0, 150.0), (120.0, 60.0), (60.0, 60.0), (61.0, 120.0), (60.0, f64::NAN)] {
        assert_eq!(speeds(&[wrong]).err(), Some(BoatSpeedError::NoSails(30.0)), "{wrong:?}");
    }
}

#[test]
fn a_boat_file_names_its_gaps() {
    let json = |gaps: &str| {
        let row = |wind_kn: u32, gaps: &str| {
            format!(r#"{{"wind_kn": {wind_kn}, "angles_deg": [45, 90, 150], "speeds_kn": [5, 8, 6]{gaps}}}"#)
        };
        format!(r#"{{"tack_cost_s": 30, "gybe_cost_s": 30, "speeds": [{}, {}]}}"#, row(8, ""), row(12, gaps))
    };
    let may_hold = |gaps: &str| {
        let boat = Boat::from_json(&json(gaps)).unwrap();
        boat.speeds.in_wind(13.0).has_sails_at(100.0)
    };
    assert!(may_hold(""));
    assert!(may_hold(r#", "no_sails_deg": []"#));
    assert!(!may_hold(r#", "no_sails_deg": [[90, 150]]"#));
    let wrong = Boat::from_json(&json(r#", "no_sails_deg": [[90, 140]]"#));
    assert!(matches!(wrong, Err(BoatFileError::Speeds(BoatSpeedError::NoSails(_)))));
}
