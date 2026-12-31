//! Courses with marks, with answers worked out by hand.

#![allow(clippy::unwrap_used)]

mod made_up;

use made_up::{GYBE_COST_S, HOUR_S, MadeUpWind, SteadyCurrent, TACK_COST_S, assert_close, at, boat, passage};
use weather_router_engine::conditions::Current;
use weather_router_engine::course::{Mark, Side, plan_course};
use weather_router_engine::land::Land;
use weather_router_engine::plan::{Plan, PlanError};
use weather_router_engine::route::{Effort, Passage, RouteError};
use weather_router_engine::sphere::{Position, distance_nm, initial_bearing_deg, normalize_lon_deg, offset};

/// The mark is a mile from the places before and after it.
const MARK: Position = Position { lat_deg: 0.0, lon_deg: 0.0 };
const LEG_NM: f64 = 1.0;

fn to(side: Side) -> Mark {
    Mark { position: MARK, side: Some(side) }
}

fn from_mark(bearing_deg: f64, miles: f64) -> Position {
    let (sin, cos) = bearing_deg.to_radians().sin_cos();
    offset(MARK, miles * sin, miles * cos)
}

/// How far the track goes around the mark, seen from the mark. Clockwise counts as positive.
fn turned_around_mark_deg(plan: &Plan) -> f64 {
    let bearing_deg = |place: Position| initial_bearing_deg(MARK, place);
    let legs = plan.sailed.points.windows(2);
    legs.map(|leg| normalize_lon_deg(bearing_deg(leg[1].position) - bearing_deg(leg[0].position))).sum()
}

/// A boat that sails straight past a mark to starboard goes half a turn around it, clockwise. A
/// turn of the course towards the mark adds to that, and one away from it takes off. If the course
/// goes nearly back, the mark is there to be rounded, however little it turns the other way.
fn expected_turn_deg(course_turn_deg: f64, side: Side) -> f64 {
    let clockwise = if side == Side::Starboard { 1.0 } else { -1.0 };
    let towards_mark_deg = clockwise * course_turn_deg;
    let around_deg = 180.0 + towards_mark_deg;
    clockwise * if towards_mark_deg < -135.0 { around_deg + 360.0 } else { around_deg }
}

/// Sails north to the mark, past it, and on in every direction, and checks the side by the way the
/// track winds around the mark.
fn check_sides(wind_from_deg: f64) {
    let (boat, water) = (boat(), Land::default());
    let wind = MadeUpWind(move |_, _| (12.0, wind_from_deg));
    for course_turn_deg in (-180..180).step_by(30).map(f64::from) {
        let (start, finish) = (from_mark(180.0, LEG_NM), from_mark(course_turn_deg, LEG_NM));
        for side in [Side::Port, Side::Starboard] {
            // Next to the start, because a course that ends right there has two ways to turn.
            let passage = passage(&boat, &wind, &water, start, offset(finish, 0.005, 0.0));
            let plan = plan_course(&passage, &[to(side)], Effort::Quick).unwrap();
            let turned_deg = turned_around_mark_deg(&plan);
            let expected_deg = expected_turn_deg(course_turn_deg, side);
            assert!(
                (turned_deg - expected_deg).abs() < 1.0,
                "wind from {wind_from_deg}, turn {course_turn_deg}, {side:?}: {turned_deg}, not {expected_deg}"
            );
            assert!(plan.touches.is_empty());
            let passed = plan.sailed.points[plan.marks[0]].position;
            assert!((0.045..0.06).contains(&distance_nm(passed, MARK)));
        }
    }
}

/// With the wind from the north the leg to the mark is a beat, and from the south it is gybed. A
/// boat that turns up from the side could then pass a mark on the wrong side before it goes around.
#[test]
fn marks_are_left_on_their_side_after_a_beat() {
    check_sides(0.0);
}

#[test]
fn marks_are_left_on_their_side_on_other_courses() {
    check_sides(200.0);
}

/// The island is a square of 2 miles with a lake in the middle, which is no place to pass it.
#[test]
fn an_island_is_a_mark_too() {
    let square = |half_deg: f64| {
        [(-1.0, -1.0), (-1.0, 1.0), (1.0, 1.0), (1.0, -1.0)]
            .map(|(y, x)| at(y * half_deg, x * half_deg))
            .to_vec()
    };
    let island = Land::new(vec![square(1.0 / 60.0), square(0.5 / 60.0), square(0.1 / 60.0)]);
    assert!(island.is_on_land(MARK) && !island.is_on_land(from_mark(90.0, 0.3)));
    for wind_from_deg in [0.0, 230.0] {
        let wind = MadeUpWind(move |_, _| (12.0, wind_from_deg));
        for (course_turn_deg, side) in
            [(180.0, Side::Port), (180.0, Side::Starboard), (-90.0, Side::Port), (90.0, Side::Port)]
        {
            let boat = boat();
            let finish = offset(from_mark(course_turn_deg, 6.0), 0.01, 0.0);
            let passage = passage(&boat, &wind, &island, from_mark(180.0, 6.0), finish);
            let plan = plan_course(&passage, &[to(side)], Effort::Quick).unwrap();
            let expected_deg = expected_turn_deg(course_turn_deg, side);
            assert!((turned_around_mark_deg(&plan) - expected_deg).abs() < 1.0);
            assert!(plan.touches.is_empty());
            let passed = plan.sailed.points[plan.marks[0]].position;
            assert!(distance_nm(passed, MARK) < 1.6 && !island.is_near(passed, 0.049));
        }
    }
}

/// Six miles east and six miles back, across the wind both ways. The boat comes back on the other
/// tack, which costs a tack or a gybe.
#[test]
fn a_turn_at_a_mark_takes_its_time() {
    let (boat, water) = (boat(), Land::default());
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let leg_h = 6.0 / boat.speeds.in_wind(12.0).speed_kn(90.0);
    let west = from_mark(270.0, 6.0);
    let hours_to = |finish: Position| {
        let passage = passage(&boat, &wind, &water, west, finish);
        let mark = Mark { position: MARK, side: None };
        let plan = plan_course(&passage, &[mark], Effort::Full).unwrap();
        let (searched_s, sailed_s) = (plan.route.duration_s(), plan.sailed.duration_s());
        assert_close(searched_s, sailed_s, 0.01);
        assert!(distance_nm(plan.sailed.points[plan.marks[0]].position, MARK) < 0.01);
        sailed_s / HOUR_S
    };
    assert_close(hours_to(from_mark(90.0, 6.0)), 2.0 * leg_h, 0.001);
    let turning_s = (hours_to(offset(west, 0.0, 0.01)) - 2.0 * leg_h) * HOUR_S;
    assert!((TACK_COST_S - 5.0..GYBE_COST_S + 5.0).contains(&turning_s), "the turn took {turning_s} s");
}

#[test]
fn a_course_that_cannot_be_sailed_says_where() {
    let boat = boat();
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let north_of = |lat_deg: f64| vec![at(lat_deg, -5.0), at(lat_deg, 5.0), at(5.0, 5.0), at(5.0, -5.0)];
    let coast = Land::new(vec![north_of(-0.01)]);
    let passage = passage(&boat, &wind, &coast, from_mark(225.0, 6.0), from_mark(160.0, 6.0));
    let error = |mark: Mark| plan_course(&passage, &[mark], Effort::Quick).err().unwrap();
    // The mark is in a mainland. It can be left to starboard from the water south of it, but not to port.
    let without_side = error(Mark { position: MARK, side: None });
    assert_eq!(without_side.to_string(), format!("leg 1: {}", RouteError::FinishOnLand));
    assert!(matches!(error(to(Side::Starboard)), PlanError::NoWaterAtMark { number: 1 }));
    assert!(plan_course(&passage, &[to(Side::Port)], Effort::Quick).is_ok());
}

/// Next to the mark there is no wind to speak of, and from a mile and a half to the east there is
/// a lot. A boat that has to pass west of the mark would like to go around the far end of a line
/// that only reaches a mile to the east. In the first two winds it does, and needs a longer line. In
/// the others the short line is enough, before the mark and after it.
#[test]
fn no_wind_is_worth_passing_on_the_wrong_side() {
    let (boat, water) = (boat(), Land::default());
    let winds = [
        (45.0, 1.2, 2.0, 12.0),
        (45.0, 1.05, 2.0, 12.0),
        (45.0, 1.1, 4.0, 6.0),
        (90.0, 1.1, 4.0, 6.0),
        (90.0, 0.3, 4.0, 6.0),
    ];
    for (wind_from_deg, east_nm, light_kn, away_nm) in winds {
        let wind = MadeUpWind(move |place: Position, _| {
            (if place.lon_deg * 60.0 > east_nm { 14.0 } else { light_kn }, wind_from_deg)
        });
        let passage = passage(&boat, &wind, &water, from_mark(180.0, away_nm), from_mark(0.0, away_nm));
        let plan = plan_course(&passage, &[to(Side::Starboard)], Effort::Quick).unwrap();
        assert_close(turned_around_mark_deg(&plan), 180.0, 0.01);
        assert!(plan.wrong_side.is_empty());
    }
}

/// The wind comes and goes in patches a few miles wide, and nearly dies between them. There the two
/// searches take other ways, and in these winds the quick one once arrived first.
#[test]
fn the_full_search_never_loses_to_the_quick_one() {
    let (boat, water) = (boat(), Land::default());
    for patches in [27.0, 37.0] {
        let wind = MadeUpWind(move |place: Position, time_s: f64| {
            let (north_nm, east_nm) = (place.lat_deg * 60.0, place.lon_deg * 60.0);
            let hours = time_s / HOUR_S;
            let patch = (north_nm / 3.0 + patches).sin() * (east_nm / 4.0 + hours + 2.0 * patches).cos();
            let swing = (east_nm / 5.0 - hours + patches).sin();
            (6.0 + 5.5 * patch, 180.0 + 5.0 * patches + 25.0 * swing)
        });
        let passage = passage(&boat, &wind, &water, MARK, from_mark(0.0, 60.0));
        let [full_s, quick_s] = [Effort::Full, Effort::Quick]
            .map(|effort| plan_course(&passage, &[], effort).unwrap().sailed.duration_s());
        assert!(full_s <= quick_s, "patches {patches}: {full_s} {quick_s}");
    }
}

/// A box from one corner to the other, in miles east and north of the mark.
fn land_box(west_nm: f64, south_nm: f64, east_nm: f64, north_nm: f64) -> Vec<Position> {
    [(west_nm, south_nm), (east_nm, south_nm), (east_nm, north_nm), (west_nm, north_nm)]
        .map(|(east_nm, north_nm)| offset(MARK, east_nm, north_nm))
        .to_vec()
}

/// A buoy lies 0.09 miles off a peninsula. There is no room between the two, and the water on the
/// far side of the peninsula is not next to the buoy.
#[test]
fn a_mark_is_not_passed_behind_other_land() {
    let boat = boat();
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let peninsula = Land::new(vec![land_box(0.09, -10.0, 1.09, 20.0)]);
    let course = |side: Side| {
        let passage = passage(&boat, &wind, &peninsula, offset(MARK, -3.0, -5.0), offset(MARK, -3.0, 5.0));
        plan_course(&passage, &[to(side)], Effort::Quick)
    };
    assert!(matches!(course(Side::Port), Err(PlanError::NoWaterAtMark { number: 1 })));
    assert!(course(Side::Starboard).unwrap().sailed.duration_s() < 2.5 * HOUR_S);

    // An island as a mark can be crossed on the way to its water, but not the neighbor behind a
    // gap that is too narrow for a boat.
    let neighbors = |gap_nm: f64| {
        Land::new(vec![land_box(-1.0, -1.0, 1.0, 1.0), land_box(1.0 + gap_nm, -1.0, 3.0 + gap_nm, 1.0)])
    };
    let past_island = |gap_nm: f64| {
        let islands = neighbors(gap_nm);
        let passage = passage(&boat, &wind, &islands, from_mark(180.0, 6.0), from_mark(0.0, 6.0));
        plan_course(&passage, &[to(Side::Port)], Effort::Quick).map(|plan| plan.sailed.duration_s())
    };
    assert!(matches!(past_island(0.09), Err(PlanError::NoWaterAtMark { number: 1 })));
    assert!(past_island(0.5).is_ok());
}

/// Two walls make the boat sail an S. Between them it goes south past the mark, although the finish
/// is north of the start. Port is then east.
#[test]
fn the_side_of_a_mark_follows_the_way_over_water() {
    let boat = boat();
    let wind = MadeUpWind(|_, _| (12.0, 90.0));
    for mark_east_nm in [-1.5, 0.0, 1.5] {
        let walls = Land::new(vec![land_box(-3.0, -60.0, -2.8, 6.0), land_box(2.8, -6.0, 3.0, 60.0)]);
        let mark = offset(MARK, mark_east_nm, 0.0);
        for (side, sign) in [(Side::Port, -1.0), (Side::Starboard, 1.0)] {
            let passage = passage(&boat, &wind, &walls, offset(MARK, -6.0, -6.0), offset(MARK, 6.0, 6.0));
            let plan =
                plan_course(&passage, &[Mark { position: mark, side: Some(side) }], Effort::Quick).unwrap();
            let going_south = plan
                .sailed
                .points
                .windows(2)
                .find(|leg| leg[0].position.lat_deg > 0.0 && leg[1].position.lat_deg <= 0.0);
            let passed_deg = going_south.unwrap()[0].position.lon_deg - mark.lon_deg;
            assert!(passed_deg * sign > 0.0, "{side:?}, mark at {mark_east_nm}: {} miles", passed_deg * 60.0);
        }
    }
}

#[test]
fn a_mark_at_an_end_of_the_course_has_no_side() {
    let (boat, water) = (boat(), Land::default());
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let far = from_mark(90.0, 6.0);
    let error = |start: Position, finish: Position, marks: &[Mark]| {
        plan_course(&passage(&boat, &wind, &water, start, finish), marks, Effort::Quick).err().unwrap()
    };
    for (start, finish) in [(MARK, far), (far, MARK)] {
        let words = error(start, finish, &[to(Side::Port)]).to_string();
        assert!(words.starts_with("mark 1 is in the same place as the"), "{words}");
    }
    let words = error(far, from_mark(0.0, 6.0), &[to(Side::Port), to(Side::Port)]).to_string();
    assert!(words.starts_with("mark 1 is in the same place as the"), "{words}");
}

/// A current of 2 knots sets to the south, in a narrow channel between two coasts. The search steps over a strip
/// without wind, but in it the boat drifts ashore.
#[test]
fn a_course_says_where_it_touches_land() {
    let boat = boat();
    let wind = MadeUpWind(|place: Position, _| {
        (if (20.0..20.4).contains(&(place.lon_deg * 60.0)) { 0.0 } else { 12.0 }, 0.0)
    });
    let current = SteadyCurrent(Current { east_kn: 0.0, north_kn: -2.0 });
    let coast = Land::new(vec![land_box(-10.0, -5.0, 70.0, -0.1), land_box(-10.0, 0.1, 70.0, 5.0)]);
    let passage =
        Passage { current: Some(&current), ..passage(&boat, &wind, &coast, MARK, from_mark(90.0, 60.0)) };
    let mark = Mark { position: from_mark(90.0, 40.0), side: None };
    let plan = plan_course(&passage, &[mark], Effort::Quick).unwrap();
    // Once it is on land, it stays there for a while.
    assert!((19.9..20.5).contains(&(plan.touches[0].lon_deg * 60.0)));
}

/// The boat has 3 knots and the current that sets it east has 4, so it cannot get to the west side.
#[test]
fn a_mark_on_the_wrong_side_is_named() {
    let (boat, water) = (boat(), Land::default());
    let wind = MadeUpWind(|_, _| (3.0, 0.0));
    let current = SteadyCurrent(Current { east_kn: 4.0, north_kn: 0.0 });
    let passage =
        Passage { current: Some(&current), ..passage(&boat, &wind, &water, MARK, from_mark(90.0, 6.0)) };
    let mark = Mark { position: from_mark(90.0, 3.0), side: Some(Side::Port) };
    let plan = plan_course(&passage, &[mark], Effort::Quick).unwrap();
    assert!(plan.wrong_side.is_empty());
}
