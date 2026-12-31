//! Checks which sails the boat has up, and what a change of them costs.

#![allow(clippy::unwrap_used)]

mod made_up;

use made_up::{HOUR_S, MadeUpWind, Random, assert_close, boat, miles, passage, strip_and_dying_wind};
use weather_router_engine::band::Band;
use weather_router_engine::boat::{Boat, BoatSpeeds, Motoring, WindRow};
use weather_router_engine::boat_file::BoatFileError;
use weather_router_engine::course::{Mark, plan_course};
use weather_router_engine::land::Land;
use weather_router_engine::plan::{Plan, plan};
use weather_router_engine::route::{Effort, Passage, find_route_with};
use weather_router_engine::sails::{SailRow, SailSet, SailTable};
use weather_router_engine::simulator::SailedPoint;
use weather_router_engine::sphere::{Position, offset};

const CHANGE_COST_S: f64 = 300.0;

/// A jib up to 100 degrees from the wind, and a spinnaker from some angle on.
fn boat_with_sails(spinnaker_from_deg: f64) -> Boat {
    let row =
        |wind_kn| SailRow { wind_kn, sets: vec![(45.0, 0), (100.0, 0), (spinnaker_from_deg, 1), (180.0, 1)] };
    let names = ["jib", "spinnaker"].map(String::from).to_vec();
    Boat { sails: SailTable::new(names, CHANGE_COST_S, vec![row(4.0), row(25.0)]), ..boat() }
}

/// 20 miles north. The wind comes from ahead of the beam, and after 10 miles from the southwest.
fn turning_wind(place: Position, _: f64) -> (f64, f64) {
    (12.0, if place.lat_deg * 60.0 < 10.0 { 290.0 } else { 230.0 })
}

/// The same course without the cost takes exactly one change less. The boat may sail other corners to
/// save some of it, but no more than 1 percent of the way.
#[test]
fn one_change_of_sails_costs_its_time_once() {
    let (plain, with_sails, water) = (boat(), boat_with_sails(101.0), Land::default());
    let wind = MadeUpWind(turning_wind);
    for effort in [Effort::Full, Effort::Quick] {
        let sail = |boat: &Boat| {
            let passage = passage(boat, &wind, &water, miles(0.0, 0.0), miles(20.0, 0.0));
            plan(&passage, effort).unwrap()
        };
        let (free, costly) = (sail(&plain), sail(&with_sails));
        assert_eq!(free.sailed.summary().sail_changes, 0);
        assert_eq!(costly.sailed.summary().sail_changes, 1);
        // The search and the sailed route agree on it.
        for (free_s, costly_s) in [
            (free.route.duration_s(), costly.route.duration_s()),
            (free.sailed.duration_s(), costly.sailed.duration_s()),
        ] {
            assert_close(costly_s, free_s + CHANGE_COST_S, 0.01);
        }
        let points = &costly.sailed.points;
        assert_eq!(points[0].sails, Some(0));
        assert_eq!(points[points.len() - 1].sails, Some(1));
        assert!(free.sailed.points.iter().all(|point| point.sails.is_none()));
    }
}

/// The wind swings by 16 degrees around the angle at which the sails change, every half hour.
#[test]
fn a_swinging_wind_does_not_change_the_sails_back_and_forth() {
    let (boat, water) = (boat_with_sails(120.0), Land::default());
    let swing = |time_s: f64| 8.0 * (time_s / (0.5 * HOUR_S) * std::f64::consts::TAU).sin();
    let wind = MadeUpWind(move |_, time_s: f64| (12.0, 250.0 + swing(time_s)));
    let passage = passage(&boat, &wind, &water, miles(0.0, 0.0), miles(40.0, 0.0));
    let sailed = plan(&passage, Effort::Full).unwrap().sailed;
    assert!(sailed.summary().sail_changes <= 1, "{:?}", sailed.summary());
}

/// At 100 degrees to the wind neither sail is good. At 80 degrees with the jib and at 120 with the
/// spinnaker the boat makes 10 cos(20) = 9.4 knots along its way, and only 9 straight ahead. On 20 miles
/// that saves less than 6 minutes, and a change takes 5. So it is worth one change at most.
#[test]
fn a_boat_does_not_zigzag_between_two_sails() {
    let row = |wind_kn: f64| WindRow {
        wind_kn,
        speeds: vec![(45.0, 6.0), (80.0, 10.0), (100.0, 9.0), (120.0, 10.0), (180.0, 5.0)],
        no_sails_deg: Vec::new(),
    };
    let speeds = BoatSpeeds::new(vec![row(4.0), row(25.0)]).unwrap();
    let (boat, water) = (Boat { speeds, ..boat_with_sails(120.0) }, Land::default());
    let wind = MadeUpWind(|_, _| (12.0, 260.0));
    let passage = passage(&boat, &wind, &water, miles(0.0, 0.0), miles(20.0, 0.0));
    for effort in [Effort::Full, Effort::Quick] {
        let plan = plan(&passage, effort).unwrap();
        assert!(plan.sailed.summary().sail_changes <= 1, "{:?}", plan.sailed.summary());
        for duration_s in [plan.route.duration_s(), plan.sailed.duration_s()] {
            assert!(duration_s < 1.005 * 20.0 / 9.0 * HOUR_S, "{} h", duration_s / HOUR_S);
        }
    }
}

/// The way goes around a corner, at the end of a wall or in a band of 2 miles. Sailing straight past it
/// would be sooner.
#[test]
fn a_boat_with_sails_leaves_out_no_corner_that_it_needs() {
    let (boat, water) = (boat_with_sails(101.0), Land::default());
    let wind = MadeUpWind(|_, _| (12.0, 290.0));
    let [start, corner, finish] = [miles(0.0, 0.0), miles(10.0, 0.0), miles(10.0, 10.0)];
    let wall = [(-20.0, 3.0), (9.0, 3.0), (9.0, 3.1), (-20.0, 3.1)];
    let wall = Land::new(vec![wall.map(|(north_nm, east_nm)| miles(north_nm, east_nm)).to_vec()]);
    let band = Band::around(&[start, corner, finish], 1.0).unwrap();
    let around_wall = passage(&boat, &wind, &wall, start, finish);
    let in_band = Passage { band: Some(&band), ..passage(&boat, &wind, &water, start, finish) };
    for effort in [Effort::Full, Effort::Quick] {
        let route = find_route_with(&around_wall, effort).unwrap();
        assert!(route.points.windows(2).all(|leg| !wall.is_crossed(leg[0].position, leg[1].position)));
        let route = find_route_with(&in_band, effort).unwrap();
        for leg in route.points.windows(2) {
            let middle = |a: f64, b: f64| (a + b) / 2.0 * 60.0;
            let (from, to) = (leg[0].position, leg[1].position);
            let north_nm = middle(from.lat_deg, to.lat_deg);
            let east_nm = middle(from.lon_deg, to.lon_deg);
            assert!(east_nm < 1.05 || north_nm > 8.95, "{north_nm} north, {east_nm} east");
        }
    }
}

/// A spinnaker for up to 20 knots, a full mainsail with a jib for up to 16, and two reefs for more.
fn rows_with_reefs() -> Vec<SailRow> {
    let row = |wind_kn, upwind, downwind| SailRow {
        wind_kn,
        sets: vec![(45.0, upwind), (90.0, upwind), (120.0, downwind), (180.0, downwind)],
    };
    vec![row(8.0, 0, 1), row(16.0, 0, 1), row(20.0, 2, 1), row(25.0, 2, 2), row(35.0, 3, 3)]
}

fn boat_with_reefs() -> Boat {
    let names = ["jib", "spinnaker", "first reef", "second reef"].map(String::from).to_vec();
    Boat { sails: SailTable::new(names, 60.0, rows_with_reefs()), ..boat() }
}

/// The wind swings by a knot around the 20 for which the spinnaker is named at most, every 10 minutes. It
/// comes down once, and is not worth setting again for 5 minutes.
#[test]
fn the_spinnaker_does_not_go_up_and_down_at_its_highest_wind() {
    let (boat, water) = (boat_with_reefs(), Land::default());
    let wind =
        MadeUpWind(|_, time_s: f64| (20.0 + (time_s / (HOUR_S / 6.0) * std::f64::consts::TAU).sin(), 210.0));
    let passage = passage(&boat, &wind, &water, miles(0.0, 0.0), miles(30.0, 0.0));
    let sailed = plan(&passage, Effort::Full).unwrap().sailed;
    assert!(sailed.summary().sail_changes <= 1, "{:?}", sailed.summary());
}

/// The points at which sails are up in more wind than any line of the table names them for. Above the
/// table its last line counts. At the last point the boat has arrived, and that only repeats the
/// sails of the minute before.
fn in_too_much_wind(plan: &Plan, rows: &[SailRow]) -> Vec<SailedPoint> {
    let last_line_kn = rows.last().unwrap().wind_kn;
    let highest_kn = |set: SailSet| {
        let names_it = |row: &&SailRow| row.sets.iter().any(|&(_, named)| named == set);
        rows.iter().rev().find(names_it).unwrap().wind_kn
    };
    let is_too_much = |point: &&SailedPoint| {
        !point.is_motoring && point.wind.speed_kn.min(last_line_kn) > highest_kn(point.sails.unwrap())
    };
    let points = &plan.sailed.points;
    points[..points.len() - 1].iter().filter(is_too_much).copied().collect()
}

/// How many minutes a boat sails in more than 25 knots in a buoy race with up to 6 marks and legs of half
/// a mile to 3 miles. The wind rises and falls between 5 and 40 knots and turns.
fn check_sails_in_race(number: u32) -> usize {
    let (boat, water) = (boat_with_reefs(), Land::default());
    let mut random = Random(u64::from(number));
    let mut place = miles(0.0, 0.0);
    let mut places = Vec::new();
    for _ in 0..=number % 7 {
        let (sin, cos) = random.between(0.0, 360.0).to_radians().sin_cos();
        let leg_nm = random.between(0.5, 3.0);
        place = offset(place, leg_nm * sin, leg_nm * cos);
        places.push(place);
    }
    let marks: Vec<Mark> = places[1..].iter().map(|&position| Mark { position, side: None }).collect();
    let [middle_kn, swing_kn] = [random.between(12.0, 28.0), random.between(2.0, 14.0)];
    let [hours, from_deg, turn_deg] =
        [random.between(0.3, 2.0), random.between(0.0, 360.0), random.between(-60.0, 60.0)];
    let wind = MadeUpWind(move |place: Position, time_s: f64| {
        let swing = (time_s / HOUR_S / hours * std::f64::consts::TAU + place.lat_deg * 60.0).sin();
        ((middle_kn + swing_kn * swing).max(5.0), from_deg + turn_deg * time_s / HOUR_S)
    });
    let passage = passage(&boat, &wind, &water, miles(0.0, 0.0), places[0]);
    let effort = if number % 12 == 0 { Effort::Full } else { Effort::Quick };
    let plan = plan_course(&passage, &marks, effort).unwrap();
    let wrong = in_too_much_wind(&plan, &rows_with_reefs());
    assert!(wrong.is_empty(), "race {number}: {} points, first {:?}", wrong.len(), wrong[0]);
    plan.sailed.points.iter().filter(|point| point.wind.speed_kn > 25.0).count()
}

/// The next mark is never far, and that is no reason to keep a spinnaker up in a gale.
#[test]
fn no_sails_stay_up_in_more_wind_than_the_table_names_them_for() {
    const RACES: u32 = 48;
    const THREADS: u32 = 4;
    let strong_minutes: usize = std::thread::scope(|scope| {
        let threads: Vec<_> = (0..THREADS)
            .map(|first| {
                scope.spawn(move || {
                    (first..RACES).step_by(THREADS as usize).map(check_sails_in_race).sum::<usize>()
                })
            })
            .collect();
        threads.into_iter().map(|thread| thread.join().unwrap()).sum()
    });
    // Without much time in strong wind the test would say nothing.
    assert!(strong_minutes > 300, "{strong_minutes}");
}

/// On the way the boat has its sails up already, so the first ones are not free.
#[test]
fn sails_that_are_up_at_the_start_have_to_be_changed() {
    let (boat, water) = (boat_with_sails(101.0), Land::default());
    let wind = MadeUpWind(|_, _| (12.0, 230.0));
    let fresh = passage(&boat, &wind, &water, miles(0.0, 0.0), miles(20.0, 0.0));
    let plan = |sails| plan(&Passage { sails, ..fresh }, Effort::Full).unwrap();
    let (free, same, other) = (plan(None), plan(Some(1)), plan(Some(0)));
    let duration_s = |plan: &Plan| [plan.route.duration_s(), plan.sailed.duration_s()];
    assert_eq!(duration_s(&free), duration_s(&same));
    for (free_s, other_s) in duration_s(&free).into_iter().zip(duration_s(&other)) {
        assert!((other_s - free_s - CHANGE_COST_S).abs() < 5.0, "{free_s} {other_s}");
    }
    // The change is on the first leg already.
    let first_leg_s = |plan: &Plan| plan.route.points[1].time_unix_s - plan.route.points[0].time_unix_s;
    assert!((first_leg_s(&other) - first_leg_s(&free) - CHANGE_COST_S).abs() < 1e-3);
}

/// The boat looks for a new way behind a strip of calm, and that needs other sails than the ones that
/// are up. The change is cheap here, or the boat would do without it.
#[test]
fn a_new_plan_has_to_change_the_sails_that_are_up() {
    const CHEAP_S: f64 = 61.0;
    let (mut boat, water) = (boat_with_sails(101.0), Land::default());
    boat.sails.as_mut().unwrap().change_cost_s = CHEAP_S;
    let wind = MadeUpWind(strip_and_dying_wind);
    let passage = passage(&boat, &wind, &water, miles(0.0, 0.0), miles(0.0, 60.0));
    let sailed = plan(&passage, Effort::Full).unwrap().sailed;
    assert!(sailed.summary().sail_changes > 0);
    for leg in sailed.points.windows(2).filter(|leg| leg[0].sails != leg[1].sails) {
        assert!(leg[1].time_unix_s - leg[0].time_unix_s > CHEAP_S, "{leg:?}");
    }
}

/// Under engine nobody changes sails.
#[test]
fn the_engine_needs_no_other_sails() {
    let motoring = Some(Motoring { below_kn: 20.0, speed_kn: 21.0 });
    let (boat, water) = (Boat { motoring, ..boat_with_sails(101.0) }, Land::default());
    let wind = MadeUpWind(turning_wind);
    let passage = passage(&boat, &wind, &water, miles(0.0, 0.0), miles(20.0, 0.0));
    let sailed = plan(&passage, Effort::Full).unwrap().sailed;
    assert_eq!(sailed.summary().sail_changes, 0);
}

#[test]
fn a_boat_file_names_the_sails() {
    let json = |sets: &str, cost: &str| {
        let row = |wind_kn: u32| {
            format!(
                r#"{{"wind_kn": {wind_kn}, "angles_deg": [45, 90, 150], "speeds_kn": [5, 8, 6], "sail_sets": {sets}}}"#
            )
        };
        format!(
            r#"{{"tack_cost_s": 30, "gybe_cost_s": 30, {cost} "sail_sets": ["jib", "spinnaker"], "speeds": [{}, {}]}}"#,
            row(8),
            row(12)
        )
    };
    let cost = r#""sail_change_cost_s": 60,"#;
    let sails = Boat::from_json(&json("[0, 0, 1]", cost)).unwrap().sails.unwrap();
    assert_eq!(sails.names, ["jib", "spinnaker"]);
    assert_eq!(sails.change_cost_s, 60.0);
    assert_eq!(sails.set_for(None, 9.0, 140.0), 1);
    for (sets, cost) in [("[0, 0]", cost), ("[0, 0, 2]", cost), ("[0, 0, 1]", "")] {
        assert!(matches!(Boat::from_json(&json(sets, cost)), Err(BoatFileError::Sails)), "{sets} {cost}");
    }
}
