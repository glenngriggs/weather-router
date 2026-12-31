//! Checks the main route search against a second solver that works in another way.
//!
//! Run with `-- --nocapture` to see both times for every case.

// The second solver takes minutes without optimization.
#![cfg(not(debug_assertions))]
#![allow(clippy::unwrap_used)]

mod second_solver;

use std::f64::consts::PI;

use second_solver::fastest_route;
use weather_router_engine::boat::{Boat, BoatSpeeds, WindRow};
use weather_router_engine::conditions::{Current, CurrentField, WindField};
use weather_router_engine::land::{Barriers, Land};
use weather_router_engine::limits::Limits;
use weather_router_engine::route::{Passage, find_route};
use weather_router_engine::simulator::sail;
use weather_router_engine::sphere::{Position, distance_nm};
use weather_router_engine::wind::Wind;

const HOUR_S: f64 = 3600.0;
const FORECAST_END_S: f64 = 400.0 * HOUR_S;
const TACK_COST_S: f64 = 60.0;
const GYBE_COST_S: f64 = 90.0;
/// How far apart the two solvers may be. The brief asks for 1 percent.
const AGREEMENT: f64 = 0.01;
/// Over 84 mixes of course and steady wind the second solver was up to 0.4 percent
/// slower than the exact time, and never faster.
const SECOND_SOLVER_ERROR: f64 = 0.005;
/// Cells of the second solver between start and finish. In a steady wind only the
/// directions count, so there it can do with fewer.
const CELLS: f64 = 60.0;
const CELLS_IN_STEADY_WIND: f64 = 40.0;

/// Wind given by a formula. It says how strong and from where.
struct MadeUpWind<F>(F);

impl<F: Fn(Position, f64) -> (f64, f64)> WindField for MadeUpWind<F> {
    fn wind(&self, position: Position, time_unix_s: f64) -> Option<Wind> {
        let (speed_kn, from_deg) = (self.0)(position, time_unix_s);
        let in_forecast = (0.0..=FORECAST_END_S).contains(&time_unix_s);
        in_forecast.then_some(Wind { speed_kn, from_deg, gust_kn: None })
    }

    fn end_unix_s(&self) -> f64 {
        FORECAST_END_S
    }
}

struct SteadyCurrent(Current);

impl CurrentField for SteadyCurrent {
    fn current(&self, _: Position, _: f64) -> Option<Current> {
        Some(self.0)
    }

    fn strongest_kn(&self) -> f64 {
        self.0.east_kn.hypot(self.0.north_kn)
    }
}

fn at(lat_deg: f64, lon_deg: f64) -> Position {
    Position { lat_deg, lon_deg }
}

/// Round numbers in the style of a fast trimaran, not a real boat.
fn boat() -> Boat {
    let row = |wind_kn: f64, scale: f64| {
        let points = [
            (45.0, 0.62),
            (60.0, 0.84),
            (90.0, 1.0),
            (110.0, 1.02),
            (135.0, 0.9),
            (150.0, 0.7),
            (180.0, 0.5),
        ];
        WindRow { wind_kn, speeds: points.map(|(angle_deg, share)| (angle_deg, share * scale)).to_vec() }
    };
    let rows = vec![
        row(4.0, 4.0),
        row(8.0, 8.0),
        row(12.0, 11.0),
        row(16.0, 13.0),
        row(20.0, 14.5),
        row(25.0, 15.5),
    ];
    Boat {
        speeds: BoatSpeeds::new(rows).unwrap(),
        tack_cost_s: TACK_COST_S,
        gybe_cost_s: GYBE_COST_S,
        wave_drag: None,
    }
}

struct Case<'a> {
    name: &'a str,
    start: Position,
    finish: Position,
    wind: &'a dyn WindField,
    current: Option<&'a dyn CurrentField>,
    land: Land,
}

impl<'a> Case<'a> {
    fn new(name: &'a str, start: Position, finish: Position, wind: &'a dyn WindField) -> Self {
        Self { name, start, finish, wind, current: None, land: Land::default() }
    }

    /// Solves the case both ways and gives the hours of the second solver.
    fn compare(&self, cells: f64) -> f64 {
        let boat = boat();
        let passage = Passage {
            start: self.start,
            finish: self.finish,
            departure_unix_s: 0.0,
            boat: &boat,
            wind: self.wind,
            current: self.current,
            waves: None,
            barriers: Barriers { land: &self.land, closed: &[] },
            limits: &Limits::NONE,
        };
        let main_h = find_route(&passage).unwrap().duration_s() / HOUR_S;
        let second = fastest_route(&passage, cells).unwrap();
        let second_h = second.duration_s() / HOUR_S;
        // A faster route only counts if the boat can really sail it.
        let sailed_h = sail(&passage, &second).unwrap().duration_s() / HOUR_S;
        let difference = main_h / second_h - 1.0;
        let summary = format!(
            "{}: main {main_h:.3} h, second {second_h:.3} h (sailed {sailed_h:.3} h), main is {:+.2} percent",
            self.name,
            difference * 100.0
        );
        println!("{summary}");
        assert!((sailed_h / second_h - 1.0).abs() <= AGREEMENT, "{summary}");
        assert!(difference.abs() <= AGREEMENT, "{summary}");
        second_h
    }
}

/// A course that does not run along the grid of the second solver.
fn slanted_course() -> (Position, Position) {
    (at(-0.45, 0.0), at(0.45, 0.4))
}

/// The wind is turned around the course. Upwind and downwind the exact time is the
/// distance over the best speed made good, plus one turn.
#[test]
fn steady_wind_at_every_angle() {
    let (start, finish) = slanted_course();
    let course_deg = 0.4_f64.atan2(0.9).to_degrees();
    let boat = boat();
    let speeds = boat.speeds.in_wind(12.0);
    for (name, angle_deg) in [
        ("dead upwind", 0.0_f64),
        ("a bit off upwind", 30.0),
        ("close reach", 65.0),
        ("beam reach", 90.0),
        ("broad reach", 130.0),
        ("a bit off downwind", 160.0),
        ("dead downwind", 180.0),
    ] {
        let wind = MadeUpWind(move |_, _| (12.0, course_deg + angle_deg));
        let second_h = Case::new(name, start, finish, &wind).compare(CELLS_IN_STEADY_WIND);
        let turn_s = if angle_deg < speeds.best_upwind_deg {
            TACK_COST_S
        } else if angle_deg > speeds.best_downwind_deg {
            GYBE_COST_S
        } else {
            0.0
        };
        let exact_h = distance_nm(start, finish) / speeds.made_good_kn(angle_deg) + turn_s / HOUR_S;
        let error = second_h / exact_h - 1.0;
        assert!((-0.0002..SECOND_SOLVER_ERROR).contains(&error), "{name}: second solver off by {error}");
    }
}

#[test]
fn a_sudden_wind_shift_upwind() {
    let wind = MadeUpWind(|_, time_s: f64| (12.0, if time_s < 3.0 * HOUR_S { 0.0 } else { 40.0 }));
    Case::new("sudden shift", at(0.0, 0.0), at(1.0, 0.0), &wind).compare(CELLS);
}

#[test]
fn a_slow_wind_shift_upwind() {
    let wind = MadeUpWind(|_, time_s: f64| (12.0, 8.0 * time_s / HOUR_S - 20.0));
    Case::new("slow shift", at(0.0, 0.0), at(1.0, 0.0), &wind).compare(CELLS);
}

/// Bands of stronger and lighter wind that move east while the direction swings.
#[test]
fn wind_that_changes_smoothly_over_space_and_time() {
    let wind = MadeUpWind(|position: Position, time_s: f64| {
        let hours = time_s / HOUR_S;
        let speed_kn = 12.0 + 5.0 * (4.0 * position.lon_deg - 0.3 * hours + 2.0 * position.lat_deg).sin();
        let from_deg = 20.0 + 35.0 * (3.0 * position.lat_deg + 0.25 * hours).sin();
        (speed_kn, from_deg)
    });
    Case::new("smooth, upwind", at(40.0, -70.0), at(41.5, -69.5), &wind).compare(CELLS);
    Case::new("smooth, reaching", at(40.0, -70.0), at(40.3, -67.5), &wind).compare(CELLS);
}

/// The finish starts out just in reach on one tack. The wind heads the boat, lifts it
/// again, and is stronger to the east, so it matters early on how high to sail.
#[test]
fn a_finish_that_can_just_be_reached_on_one_tack() {
    let wind = MadeUpWind(|position: Position, time_s: f64| {
        let swing_deg = 20.0 * (time_s / HOUR_S / 8.0 * PI).sin();
        (7.0 + 4.0 * position.lon_deg, 60.0 + swing_deg)
    });
    Case::new("just in reach", at(-0.75, 0.0), at(0.75, 0.0), &wind).compare(CELLS);
}

/// Leaving early in next to no wind has to come out no worse than waiting for it.
#[test]
fn wind_that_rises_from_almost_nothing() {
    let wind = MadeUpWind(|_, time_s: f64| (0.5 + 2.0 * time_s / HOUR_S, 0.0));
    Case::new("rising wind", at(0.0, 0.0), at(0.4, 1.2), &wind).compare(CELLS);
}

#[test]
fn a_hole_of_light_air_with_a_soft_edge() {
    let wind = MadeUpWind(|position, _| {
        let miles_off = distance_nm(position, at(0.05, 1.0));
        (12.0 - 10.0 * (-(miles_off / 12.0).powi(2)).exp(), 0.0)
    });
    Case::new("light air hole", at(0.0, 0.0), at(0.0, 2.0), &wind).compare(CELLS);
}

fn island(south: f64, west: f64, north: f64, east: f64) -> Land {
    Land::new(vec![vec![at(south, west), at(south, east), at(north, east), at(north, west)]])
}

#[test]
fn an_island_in_the_way() {
    let reaching = MadeUpWind(|_, _| (12.0, 0.0));
    let mut case = Case::new("island, reaching", at(0.0, 0.0), at(0.0, 2.0), &reaching);
    case.land = island(-0.21, 0.9, 0.31, 1.1);
    case.compare(CELLS);

    let upwind = MadeUpWind(|_, _| (12.0, 80.0));
    let mut case = Case::new("island, upwind", at(0.0, 0.0), at(0.0, 2.0), &upwind);
    case.land = island(-0.61, 0.9, 0.41, 1.1);
    case.compare(CELLS);
}

#[test]
fn a_steady_current() {
    let current = SteadyCurrent(Current { east_kn: 1.0, north_kn: 2.0 });
    let (start, finish) = slanted_course();
    for (name, from_deg) in
        [("current, upwind", 20.0), ("current, reaching", 110.0), ("current, downwind", 200.0)]
    {
        let wind = MadeUpWind(move |_, _| (12.0, from_deg));
        let mut case = Case::new(name, start, finish, &wind);
        case.current = Some(&current);
        case.compare(CELLS);
    }
}
