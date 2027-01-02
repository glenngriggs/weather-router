//! Routes whose best answer can be worked out by hand.

#![allow(clippy::unwrap_used)]

mod made_up;

use std::time::Instant;

use made_up::{HOUR_S, MadeUpWind, SteadyCurrent, TACK_COST_S, assert_close, at, boat};
use weather_router_engine::boat::Boat;
use weather_router_engine::conditions::{Current, CurrentField, WindField};
use weather_router_engine::land::{Barriers, Land};
use weather_router_engine::limits::Limits;
use weather_router_engine::route::{
    Effort, Passage, Route, RouteError, find_route, find_route_with, way_over_water,
};
use weather_router_engine::simulator::sail;
use weather_router_engine::sphere::{Position, distance_nm, offset};

struct Case<'a> {
    start: Position,
    finish: Position,
    wind: &'a dyn WindField,
    current: Option<&'a dyn CurrentField>,
    land: Land,
}

impl<'a> Case<'a> {
    fn new(start: Position, finish: Position, wind: &'a dyn WindField) -> Self {
        Self { start, finish, wind, current: None, land: Land::default() }
    }

    /// The best route and its time in hours. The simulator has to agree with it.
    fn solve(&self) -> (Route, f64) {
        let boat = boat();
        let passage = self.passage(&boat);
        let route = find_route(&passage).unwrap();
        let sailed = sail(&passage, &route).unwrap();
        let (searched_h, sailed_h) = (route.duration_s() / HOUR_S, sailed.duration_s() / HOUR_S);
        assert!((sailed_h / searched_h - 1.0).abs() < 0.01, "search {searched_h} h, simulator {sailed_h} h");
        (route, searched_h)
    }

    fn passage<'b>(&'b self, boat: &'b Boat) -> Passage<'b> {
        Passage {
            start: self.start,
            finish: self.finish,
            departure_unix_s: 0.0,
            boat,
            wind: self.wind,
            current: self.current,
            waves: None,
            barriers: Barriers { land: &self.land, closed: &[] },
            limits: &Limits::NONE,
            tack: None,
            sails: None,
            band: None,
        }
    }
}

fn best_upwind_vmg_kn(wind_kn: f64) -> f64 {
    let boat = boat();
    let angle = |tenths: i32| f64::from(tenths) / 10.0;
    let vmg =
        |angle_deg: f64| boat.speeds.in_wind(wind_kn).speed_kn(angle_deg) * angle_deg.to_radians().cos();
    (300..900).map(|tenths| vmg(angle(tenths))).fold(0.0, f64::max)
}

/// The furthest the route gets to the east of a line between two places on one meridian.
fn miles_east(route: &Route) -> f64 {
    let east = |position: Position| position.lon_deg * 60.0 * position.lat_deg.to_radians().cos();
    route.points.iter().map(|point| east(point.position)).max_by(|a, b| a.abs().total_cmp(&b.abs())).unwrap()
}

#[test]
fn a_steady_reach_is_a_straight_line() {
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let (route, hours) = Case::new(at(0.0, 0.0), at(0.0, 3.0), &wind).solve();
    assert_close(hours, 180.0 / boat().speeds.in_wind(12.0).speed_kn(90.0), 0.001);
    assert!(route.points.iter().all(|point| point.position.lat_deg.abs() * 60.0 < 0.1));
}

#[test]
fn a_reach_across_the_date_line_takes_as_long_as_anywhere() {
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let (_, hours) = Case::new(at(0.0, 178.5), at(0.0, -178.5), &wind).solve();
    assert_close(hours, 180.0 / boat().speeds.in_wind(12.0).speed_kn(90.0), 0.001);
}

#[test]
fn dead_upwind_takes_the_best_vmg_plus_one_tack() {
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let (route, hours) = Case::new(at(0.0, 0.0), at(1.0, 0.0), &wind).solve();
    assert_close(hours, 60.0 / best_upwind_vmg_kn(12.0) + TACK_COST_S / HOUR_S, 0.001);
    assert!(route.points.windows(2).filter(|pair| pair[0].tack != pair[1].tack).count() <= 3);
}

/// The router has to find the gybing angles by itself.
#[test]
fn dead_downwind_is_gybed_at_the_best_angle() {
    let wind = MadeUpWind(|_, _| (12.0, 180.0));
    let (_, hours) = Case::new(at(0.0, 0.0), at(1.0, 0.0), &wind).solve();
    let speeds = boat().speeds;
    let vmg = |tenths: i32| {
        let angle_deg = f64::from(tenths) / 10.0;
        speeds.in_wind(12.0).speed_kn(angle_deg) * -angle_deg.to_radians().cos()
    };
    let best_vmg_kn = (900..=1800).map(vmg).fold(0.0, f64::max);
    assert!(best_vmg_kn > 1.1 * vmg(1800), "gybing has to pay for this test to mean anything");
    assert_close(hours, 60.0 / best_vmg_kn + 90.0 / HOUR_S, 0.01);
}

/// The boat points south of its course to make up for the current. The sails feel
/// the wind over the water, which is stronger here because the current runs into it.
#[test]
fn a_steady_current_matches_the_vector_triangle() {
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let current = SteadyCurrent(Current { east_kn: 0.0, north_kn: 2.0 });
    let mut case = Case::new(at(0.0, 0.0), at(0.0, 3.0), &wind);
    case.current = Some(&current);
    let (_, hours) = case.solve();

    // Over the water the wind is 14 kn from the north. Find the heading by halving.
    let speeds = boat().speeds;
    let north_kn =
        |heading_deg: f64| speeds.in_wind(14.0).speed_kn(heading_deg) * heading_deg.to_radians().cos() + 2.0;
    let (mut low, mut high) = (90.0, 130.0);
    for _ in 0..60 {
        let middle = (low + high) / 2.0;
        if north_kn(middle) > 0.0 { low = middle } else { high = middle }
    }
    let ground_speed_kn = speeds.in_wind(14.0).speed_kn(low) * low.to_radians().sin();
    assert_close(hours, 180.0 / ground_speed_kn, 0.001);
}

/// The best the boat can do is to spend the first 3 hours on the tack that leads to the
/// side the new wind comes from. Worked out by hand, both parts take 8.17 hours.
#[test]
fn a_known_wind_shift_is_met_on_the_correct_side() {
    for (shifted_from_deg, side) in [(40.0, 1.0), (320.0, -1.0)] {
        let shift = move |_, time_s: f64| (12.0, if time_s < 3.0 * HOUR_S { 0.0 } else { shifted_from_deg });
        let wind = MadeUpWind(shift);
        let (route, hours) = Case::new(at(0.0, 0.0), at(1.0, 0.0), &wind).solve();
        assert!(miles_east(&route) * side > 5.0, "went {} miles east", miles_east(&route));
        assert_close(hours, 8.17, 0.005);
    }
}

fn island(south: f64, west: f64, north: f64, east: f64) -> Land {
    Land::new(vec![vec![at(south, west), at(south, east), at(north, east), at(north, west)]])
}

#[test]
fn an_island_is_passed_on_the_shorter_side() {
    // The wind is on the beam. With the wind astern the boat would gybe anyway, and
    // both sides would take equally long.
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    for (south, north, side) in [(-0.10, 0.30, -1.0), (-0.30, 0.10, 1.0)] {
        let mut case = Case::new(at(0.0, 0.0), at(0.0, 2.0), &wind);
        case.land = island(south, 0.9, north, 1.1);
        let (route, _) = case.solve();
        let past_island = route.points.iter().find(|point| point.position.lon_deg > 1.0).unwrap();
        assert!(past_island.position.lat_deg * side > 0.0);
        assert_stays_off(&route, &case.land);
    }
}

/// South is shorter in miles, but the wind there is light.
#[test]
fn an_island_is_passed_on_the_side_that_is_shorter_in_time() {
    let wind = MadeUpWind(|position: Position, _| (if position.lat_deg < -0.02 { 4.0 } else { 12.0 }, 0.0));
    let mut case = Case::new(at(0.0, 0.0), at(0.0, 2.0), &wind);
    case.land = island(-0.20, 0.9, 0.25, 1.1);
    let (route, _) = case.solve();
    let past_island = route.points.iter().find(|point| point.position.lon_deg > 1.0).unwrap();
    assert!(past_island.position.lat_deg > 0.2);
    assert_stays_off(&route, &case.land);
}

fn assert_stays_off(route: &Route, land: &Land) {
    assert!(route.points.windows(2).all(|leg| !land.is_crossed(leg[0].position, leg[1].position)));
}

/// Wind of 12 kn with a round hole of lighter wind halfway along the course.
fn hole(wind_inside_kn: f64) -> impl WindField {
    MadeUpWind(move |position, _| {
        let is_inside = distance_nm(position, at(0.0, 1.5)) < 15.0;
        (if is_inside { wind_inside_kn } else { 12.0 }, 0.0)
    })
}

#[test]
fn a_hole_with_hardly_any_wind_is_sailed_around() {
    let wind = hole(2.0);
    let (route, hours) = Case::new(at(0.0, 0.0), at(0.0, 3.0), &wind).solve();
    let miles_off_line =
        route.points.iter().map(|point| point.position.lat_deg.abs() * 60.0).fold(0.0, f64::max);
    assert!((14.0..18.0).contains(&miles_off_line), "went {miles_off_line} miles off the line");
    // Around the edge is 2 tangents and an arc, 182.5 miles. At 12 kn all of it is a fast reach.
    let slowest_reach_kn = boat().speeds.in_wind(12.0).speed_kn(80.0);
    assert!(hours < 184.0 / slowest_reach_kn);
}

#[test]
fn a_hole_with_nearly_as_much_wind_is_sailed_through() {
    let wind = hole(11.5);
    let (route, hours) = Case::new(at(0.0, 0.0), at(0.0, 3.0), &wind).solve();
    let miles_off_line =
        route.points.iter().map(|point| point.position.lat_deg.abs() * 60.0).fold(0.0, f64::max);
    assert!(miles_off_line < 6.0, "went {miles_off_line} miles off the line");
    let speeds = boat().speeds;
    let straight_h = 150.0 / speeds.in_wind(12.0).speed_kn(90.0) + 30.0 / speeds.in_wind(11.5).speed_kn(90.0);
    assert!(hours < straight_h * 1.001);
}

#[test]
fn no_wind_at_all_gives_no_route_and_does_not_hang() {
    let wind = MadeUpWind(|_, _| (0.0, 0.0));
    let boat = boat();
    let case = Case::new(at(0.0, 0.0), at(0.0, 3.0), &wind);
    let started = Instant::now();
    assert_eq!(find_route(&case.passage(&boat)).unwrap_err(), RouteError::ForecastTooShort);
    assert!(started.elapsed().as_secs() < 5);
}

#[test]
fn a_finish_closed_in_by_land_gives_no_route() {
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let boat = boat();
    let mut case = Case::new(at(0.0, 0.0), at(0.0, 1.0), &wind);
    let ring = |half: f64| {
        vec![at(-half, 1.0 - half), at(-half, 1.0 + half), at(half, 1.0 + half), at(half, 1.0 - half)]
    };
    case.land = Land::new(vec![ring(0.2), ring(0.1)]);
    assert_eq!(find_route(&case.passage(&boat)).unwrap_err(), RouteError::NoWaterPath);
}

#[test]
fn a_start_or_finish_that_cannot_work_is_named() {
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let boat = boat();
    let error = |start, finish, land| {
        let case = Case { land, ..Case::new(start, finish, &wind) };
        find_route(&case.passage(&boat)).unwrap_err()
    };
    let (sea, shore) = (at(0.0, 0.0), at(0.0, 1.0));
    let land = || island(-0.2, 0.8, 0.2, 1.2);
    assert_eq!(error(sea, sea, Land::default()), RouteError::SamePlace);
    assert_eq!(error(shore, sea, land()), RouteError::StartOnLand);
    assert_eq!(error(sea, shore, land()), RouteError::FinishOnLand);
    assert_eq!(error(shore, at(0.1, 1.1), land()), RouteError::StartOnLand);
}

/// Each turn counts in full, even when it takes longer than one step of the search.
#[test]
fn a_short_beat_pays_for_its_tack() {
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    for miles in [0.5, 1.0, 2.0, 5.0] {
        let (_, hours) = Case::new(at(0.0, 0.0), at(miles / 60.0, 0.0), &wind).solve();
        assert_close(hours, miles / best_upwind_vmg_kn(12.0) + TACK_COST_S / HOUR_S, 0.012);
    }
}

/// A degree of longitude is half as wide at 60 north as at the equator.
#[test]
fn a_reach_far_north_has_shorter_degrees() {
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let (_, hours) = Case::new(at(60.0, 5.0), at(60.0, 7.0), &wind).solve();
    assert_close(hours, 60.0 / boat().speeds.in_wind(12.0).speed_kn(90.0), 0.002);
}

/// The wind grows steadily, so the way sailed is the sum of the speeds over time.
#[test]
fn a_rising_wind_is_followed_within_each_step() {
    let wind = MadeUpWind(|_, time_s: f64| (4.0 + 2.0 * time_s / HOUR_S, 0.0));
    let (_, hours) = Case::new(at(0.0, 0.0), at(0.0, 1.0), &wind).solve();
    let boat = boat();
    let (mut miles, mut seconds) = (0.0, 0.0);
    while miles < 60.0 {
        miles += boat.speeds.in_wind(4.0 + 2.0 * seconds / HOUR_S).speed_kn(90.0) / HOUR_S;
        seconds += 1.0;
    }
    assert_close(hours, seconds / HOUR_S, 0.002);
}

/// The fastest way along a course in a steady current, from every pair of headings.
fn best_along_course_kn(wind_kn: f64, current: Current, course_deg: f64) -> f64 {
    let boat = boat();
    // The wind blows from the north. The sails feel it over the moving water.
    let (from_east, from_north) = (current.east_kn, wind_kn + current.north_kn);
    let speeds = boat.speeds.in_wind(from_east.hypot(from_north));
    let from_deg = from_east.atan2(from_north).to_degrees();
    let (sin, cos) = course_deg.to_radians().sin_cos();
    let along_and_across: Vec<(f64, f64)> = (-360..360)
        .map(|half_degrees| {
            let angle_deg = f64::from(half_degrees) / 2.0;
            let (heading_sin, heading_cos) = (from_deg + angle_deg).to_radians().sin_cos();
            let boat_kn = speeds.speed_kn(angle_deg.abs());
            let east_kn = boat_kn * heading_sin + current.east_kn;
            let north_kn = boat_kn * heading_cos + current.north_kn;
            (east_kn * sin + north_kn * cos, east_kn * cos - north_kn * sin)
        })
        .collect();
    let mut best_kn: f64 = 0.0;
    for right in along_and_across.iter().filter(|speed| speed.1 > 0.0) {
        for left in along_and_across.iter().filter(|speed| speed.1 <= 0.0) {
            best_kn = best_kn.max((left.0 * right.1 - right.0 * left.1) / (right.1 - left.1));
        }
    }
    best_kn
}

#[test]
fn a_strong_side_current_is_used_upwind() {
    for (east_kn, course_deg) in [(3.0, 10.0_f64), (-3.0, 10.0), (2.0, 0.0)] {
        let wind = MadeUpWind(|_, _| (6.0, 0.0));
        let current = Current { east_kn, north_kn: 0.0 };
        let field = SteadyCurrent(current);
        let (sin, cos) = course_deg.to_radians().sin_cos();
        let mut case = Case::new(at(0.0, 0.0), offset(at(0.0, 0.0), 40.0 * sin, 40.0 * cos), &wind);
        case.current = Some(&field);
        let (_, hours) = case.solve();
        assert_close(hours, 40.0 / best_along_course_kn(6.0, current, course_deg), 0.006);
    }
}

/// The way around the wall is a third longer.
#[test]
fn a_gap_that_is_much_smaller_than_a_step_is_found() {
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let mut case = Case::new(at(0.0, 0.0), at(0.0, 5.0), &wind);
    let block =
        |south: f64, north: f64| vec![at(south, 2.2), at(south, 2.22), at(north, 2.22), at(north, 2.2)];
    let gap_deg = 0.3 / 60.0;
    case.land = Land::new(vec![block(-2.0, 0.05), block(0.05 + gap_deg, 2.0)]);
    let (route, hours) = case.solve();
    assert_close(hours, 300.0 / boat().speeds.in_wind(12.0).speed_kn(90.0), 0.01);
    assert_stays_off(&route, &case.land);
}

/// A bay with a narrow way out, on the side away from the finish.
#[test]
fn a_way_out_of_a_bay_is_found_before_a_long_passage() {
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let mut case = Case::new(at(0.0, 0.0), at(0.0, 10.0), &wind);
    let (inner, outer, half_gap) = (0.07, 0.08, 0.1 / 60.0);
    case.land = Land::new(vec![vec![
        at(half_gap, -inner),
        at(inner, -inner),
        at(inner, inner),
        at(-inner, inner),
        at(-inner, -inner),
        at(-half_gap, -inner),
        at(-half_gap, -outer),
        at(-outer, -outer),
        at(-outer, outer),
        at(outer, outer),
        at(outer, -outer),
        at(half_gap, -outer),
    ]]);
    let (route, _) = case.solve();
    assert_stays_off(&route, &case.land);
}

#[test]
fn an_island_on_the_date_line_is_in_the_way() {
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let boat = boat();
    // One coastline is stored to the west of the line and one to the east of it.
    for (west, east) in [(179.9, 180.1), (-180.1, -179.9)] {
        let mut case = Case::new(at(0.0, 179.0), at(0.0, -179.0), &wind);
        case.land = island(-0.3, west, 0.3, east);
        let (route, hours) = case.solve();
        assert!(hours > 121.0 / boat.speeds.in_wind(12.0).speed_kn(100.0));
        assert_stays_off(&route, &case.land);
    }
}

#[test]
fn a_finish_right_behind_an_island_is_reached_from_the_side() {
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let mut case = Case::new(at(0.0, 0.0), at(0.0, 1.0), &wind);
    case.land = island(-0.1, 0.98, 0.1, 0.99);
    let (route, _) = case.solve();
    assert_stays_off(&route, &case.land);
    // So close behind that the boat could try to arrive straight across it.
    case.land = island(-0.1, 0.9990, 0.1, 0.9995);
    let (route, _) = case.solve();
    assert_stays_off(&route, &case.land);
}

/// The boat gets halfway and then lies still. The answer has to come soon all the same.
#[test]
fn a_wind_that_dies_on_the_way_gives_a_clear_answer() {
    let wind = MadeUpWind(|_, time_s: f64| (if time_s < 5.0 * HOUR_S { 12.0 } else { 0.0 }, 0.0));
    let boat = boat();
    let case = Case::new(at(0.0, 0.0), at(0.0, 1.7), &wind);
    let started = Instant::now();
    assert_eq!(find_route(&case.passage(&boat)).unwrap_err(), RouteError::ForecastTooShort);
    assert!(started.elapsed().as_secs() < 20);
}

/// Water between two coasts, closed in the east and open in the west.
fn channel(half: f64, wall: f64, mouth: f64) -> Land {
    Land::new(vec![vec![
        at(half, mouth),
        at(half, wall),
        at(-half, wall),
        at(-half, mouth),
        at(-0.2, mouth),
        at(-0.2, 0.2),
        at(0.2, 0.2),
        at(0.2, mouth),
    ]])
}

/// The first steps are longer than the channel is wide, so all of them would end on land.
#[test]
fn a_narrow_channel_dead_upwind_is_beaten_out_of() {
    let wind = MadeUpWind(|_, _| (12.0, 270.0));
    let mut case = Case::new(at(0.0, 0.0), at(0.0, -5.0), &wind);
    let (half, wall) = (0.5 / 60.0, 1.0 / 60.0);
    case.land = channel(half, wall, -3.0 / 60.0);
    let (route, hours) = case.solve();
    assert_stays_off(&route, &case.land);
    assert_close(hours, 300.0 / best_upwind_vmg_kn(12.0), 0.02);
}

/// The channel is 0.4 miles wide and 2 miles long, dead upwind. In the large cells of a quick search
/// every tack throws out the one before.
#[test]
fn a_quick_search_gets_out_of_a_narrow_channel_too() {
    let wind = MadeUpWind(|_, _| (12.0, 270.0));
    let mut case = Case::new(at(0.0, 0.0), at(0.0, -1.0), &wind);
    let (half, wall, mouth) = (0.2 / 60.0, 1.0 / 60.0, -2.0 / 60.0);
    case.land = channel(half, wall, mouth);
    let boat = boat();
    let route = find_route_with(&case.passage(&boat), Effort::Quick).unwrap();
    assert_stays_off(&route, &case.land);
    assert_close(route.duration_s() / HOUR_S, 60.0 / best_upwind_vmg_kn(12.0), 0.03);
}

/// The finish is 5 miles up a channel of 0.3 miles, dead upwind. Out at sea the search has room to spread,
/// so it does not run out of points when the long steps do not get in.
#[test]
fn a_harbor_at_the_end_of_a_narrow_channel_dead_upwind_is_reached() {
    let wind = MadeUpWind(|_, _| (12.0, 90.0));
    let mut case = Case::new(at(0.0, -0.25), at(0.0, 0.0), &wind);
    let (half, wall, mouth) = (0.15 / 60.0, 1.0 / 60.0, -5.0 / 60.0);
    case.land = channel(half, wall, mouth);
    let (route, hours) = case.solve();
    assert_stays_off(&route, &case.land);
    // A leg across the channel at 45 degrees is 0.42 miles long, and each one ends with a tack. The boat does not
    // get right up to the shores, so it takes a little longer.
    let tacks = 5.0 / 0.3;
    let hours_upwind = 15.0 / best_upwind_vmg_kn(12.0) + tacks * TACK_COST_S / HOUR_S;
    assert!((1.0..1.08).contains(&(hours / hours_upwind)), "{hours} h, by hand {hours_upwind} h");
}

/// The same harbor. A quick search keeps its first route through narrow water, but if limits are set, it also
/// makes the second pass. No wind comes near this limit, so only the second pass makes that route faster.
#[test]
fn a_quick_search_looks_twice_in_narrow_water_if_limits_are_set() {
    let wind = MadeUpWind(|_, _| (12.0, 90.0));
    let mut case = Case::new(at(0.0, -0.25), at(0.0, 0.0), &wind);
    case.land = channel(0.15 / 60.0, 1.0 / 60.0, -5.0 / 60.0);
    let (boat, far_off) = (boat(), Limits { wind_kn: Some(60.0), ..Limits::NONE });
    let passage = case.passage(&boat);
    let hours =
        |passage: &Passage, effort: Effort| find_route_with(passage, effort).unwrap().duration_s() / HOUR_S;
    let once = hours(&passage, Effort::Quick);
    let twice = hours(&Passage { limits: &far_off, ..passage }, Effort::Quick);
    assert!(twice < once, "{twice} h against {once}");
}

/// The channel is 0.1 miles wide and 4 miles long, and the finish is 120 miles away. Steps that are short
/// enough for the channel would be far too short for the sea behind it.
#[test]
fn a_narrow_channel_at_the_start_of_a_long_passage_is_beaten_out_of() {
    let wind = MadeUpWind(|_, _| (12.0, 270.0));
    let mut case = Case::new(at(0.0, 0.0), at(2.0, -4.0 / 60.0), &wind);
    case.land = channel(0.05 / 60.0, 1.0 / 60.0, -4.0 / 60.0);
    let (route, hours) = case.solve();
    assert_stays_off(&route, &case.land);
    let tacks = 4.0 / 0.1;
    let hours_out = 4.0 / best_upwind_vmg_kn(12.0) + tacks * TACK_COST_S / HOUR_S;
    let hours_at_sea = 120.0 / boat().speeds.in_wind(12.0).speed_kn(90.0);
    let by_hand = hours_out + hours_at_sea;
    assert!((0.99..1.03).contains(&(hours / by_hand)), "{hours} h, by hand {by_hand} h");
}

#[test]
fn a_long_calm_on_the_way_is_waited_out() {
    // From 14 kn down to 1 kn between hours 2 and 50, with a ramp of an hour on both sides.
    let lull = MadeUpWind(|_, time_s: f64| {
        let hours = time_s / HOUR_S;
        let share = (2.0 - hours).max(hours - 50.0).clamp(0.0, 1.0);
        (1.0 + 13.0 * share, 0.0)
    });
    let late = MadeUpWind(|_, time_s: f64| (if time_s < 24.0 * HOUR_S { 0.0 } else { 14.0 }, 0.0));
    let boat = boat();
    let reach_kn = boat.speeds.in_wind(14.0).speed_kn(90.0);
    let winds: [(&dyn WindField, f64); 2] = [(&lull, 53.0), (&late, 24.0 + 61.0 / reach_kn)];
    for (wind, latest_h) in winds {
        let case = Case::new(at(0.0, 0.0), at(0.0, 1.0), wind);
        let hours = find_route(&case.passage(&boat)).unwrap().duration_s() / HOUR_S;
        assert!(hours < latest_h, "took {hours} hours, not {latest_h}");
    }
}

#[test]
fn a_long_slanted_coast_does_not_wear_out_the_search() {
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let mut case = Case::new(at(0.0, 0.0), at(0.0, 1.0), &wind);
    case.land = Land::new(vec![vec![at(-0.5, 0.1), at(-0.49, 0.1), at(0.5, 0.9), at(0.49, 0.9)]]);
    let started = Instant::now();
    let (route, _) = case.solve();
    assert_stays_off(&route, &case.land);
    assert!(started.elapsed().as_secs() < 10);
}

/// No long step goes through the gap by chance, although it lies on the straight line.
#[test]
fn a_gap_on_the_straight_line_is_found() {
    let wind = MadeUpWind(|_, _| (12.0, 60.0));
    let half_gap = 0.075 / 60.0;
    for middle in [0.0, 0.02] {
        let mut case = Case::new(at(0.0, 0.0), at(0.0, 5.0), &wind);
        let block =
            |south: f64, north: f64| vec![at(south, 1.0), at(south, 1.003), at(north, 1.003), at(north, 1.0)];
        case.land = Land::new(vec![block(-6.0, middle - half_gap), block(middle + half_gap, 6.0)]);
        let (route, hours) = case.solve();
        assert!(hours < 53.0, "took {hours} hours");
        assert_stays_off(&route, &case.land);
    }
}

#[test]
fn a_way_into_a_bay_and_out_of_it_begins_at_the_start() {
    let bay = [
        at(0.1, 0.9),
        at(-0.1, 0.9),
        at(-0.1, 1.1),
        at(0.1, 1.1),
        at(0.1, 1.08),
        at(-0.08, 1.08),
        at(-0.08, 0.92),
        at(0.1, 0.92),
    ];
    let land = Land::new(vec![bay.to_vec()]);
    let (outside, inside) = (at(0.0, 0.0), at(0.0, 1.0));
    for (start, finish) in [(outside, inside), (inside, outside)] {
        let way = way_over_water(Barriers { land: &land, closed: &[] }, start, finish).unwrap();
        assert_eq!((way[0], way[way.len() - 1]), (start, finish));
    }
}

#[test]
fn a_foul_current_takes_longer_than_the_first_look_ahead() {
    let wind = MadeUpWind(|_, _| (6.0, 0.0));
    let current = SteadyCurrent(Current { east_kn: -4.5, north_kn: 0.0 });
    let mut case = Case::new(at(0.0, 0.0), at(0.0, 0.5), &wind);
    case.current = Some(&current);
    case.solve();
}

#[test]
fn an_island_across_the_date_line_is_land() {
    let land = island(-0.3, 179.9, 0.3, 180.1);
    assert!([179.95, -179.95, 180.0].iter().all(|&lon_deg| land.is_on_land(at(0.0, lon_deg))));
    assert!(!land.is_on_land(at(0.0, -179.85)));
}
