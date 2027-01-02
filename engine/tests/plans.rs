//! What a crew can ask for besides the fastest route, with answers worked out by hand.

#![allow(clippy::unwrap_used)]

mod made_up;

use made_up::{
    EndingWind, FORECAST_END_S, GYBE_COST_S, HOUR_S, MadeUpWind, Random, SteadyCurrent, TACK_COST_S,
    assert_close, at, boat, miles, passage, strip_and_dying_wind,
};
use weather_router_engine::band::{Band, BandError};
use weather_router_engine::boat::{Boat, Motoring};
use weather_router_engine::conditions::{Current, ScaledWind, WaveField, Waves, WindField};
use weather_router_engine::land::Land;
use weather_router_engine::limits::Limits;
use weather_router_engine::plan::{Plan, PlanError, plan};
use weather_router_engine::route::{Effort, Passage, Route, RoutePoint, Tack, find_route, find_route_with};
use weather_router_engine::simulator::{SailError, sail};
use weather_router_engine::sphere::{Position, distance_nm};
use weather_router_engine::wind::Wind;

const START: Position = Position { lat_deg: 0.0, lon_deg: 0.0 };

fn plan_to(finish: Position, boat: &Boat, wind: &dyn WindField) -> Plan {
    plan(&passage(boat, wind, &Land::default(), START, finish), Effort::Full).unwrap()
}

fn hours(plan: &Plan) -> f64 {
    plan.sailed.duration_s() / HOUR_S
}

/// An engine that gives 6 knots, for a boat that would sail slower than 3.
fn with_engine() -> Boat {
    Boat { motoring: Some(Motoring { below_kn: 3.0, speed_kn: 6.0 }), ..boat() }
}

#[test]
fn an_engine_drives_the_boat_straight_through_a_calm() {
    let plan = plan_to(miles(18.0, 24.0), &with_engine(), &MadeUpWind(|_, _| (0.0, 0.0)));
    assert_close(hours(&plan), 30.0 / 6.0, 0.005);
    let summary = plan.sailed.summary();
    assert_close(summary.motoring_hours, 5.0, 0.005);
    assert_close(summary.sailed_nm, 30.0, 0.005);
    assert_eq!((summary.tacks, summary.gybes, summary.upwind_share), (0, 0, 0.0));
    assert!(plan.sailed.points.iter().all(|point| point.is_motoring));
}

/// In 4 knots of wind the boat can sail 2.5 to 3.4 knots upwind of 60 degrees, and 4 across it.
#[test]
fn the_engine_starts_only_where_sailing_is_too_slow() {
    let light = MadeUpWind(|_, _| (4.0, 0.0));
    let upwind = plan_to(miles(30.0, 0.0), &with_engine(), &light);
    assert_close(hours(&upwind), 5.0, 0.005);
    let across = plan_to(miles(-3.0, 30.0), &with_engine(), &light);
    assert!(across.sailed.points.iter().any(|point| !point.is_motoring));

    let fresh = MadeUpWind(|_, _| (12.0, 0.0));
    let (with, without) =
        (plan_to(miles(12.0, 0.0), &with_engine(), &fresh), plan_to(miles(12.0, 0.0), &boat(), &fresh));
    assert_eq!(hours(&with), hours(&without));
    assert_eq!(with.sailed.summary().motoring_hours, 0.0);
}

/// Across the wind at 11 knots for two hours, and then the wind is gone.
#[test]
fn the_engine_takes_over_when_the_wind_dies() {
    let wind = MadeUpWind(|_, time_s: f64| (if time_s < 2.0 * HOUR_S { 12.0 } else { 0.0 }, 0.0));
    let plan = plan_to(miles(0.0, 2.0 * 11.0 + 3.0 * 6.0), &with_engine(), &wind);
    assert_close(hours(&plan), 5.0, 0.01);
    assert_close(plan.sailed.summary().motoring_hours, 3.0, 0.02);
    let starts = plan.sailed.points.iter().find(|point| point.is_motoring).unwrap();
    assert_close(starts.time_unix_s, 2.0 * HOUR_S, 0.01);
}

/// Six knots through the water against 3.6 across the track leave 4.8 along it.
#[test]
fn under_engine_the_boat_holds_its_track_in_a_current() {
    let (boat, water) = (with_engine(), Land::default());
    let wind = MadeUpWind(|_, _| (0.0, 0.0));
    let current = SteadyCurrent(Current { east_kn: 3.6, north_kn: 0.0 });
    // The drift makes 3.6 knots of wind over the water, in which no boat of ours sails at 5.
    let boat = Boat { motoring: Some(Motoring { below_kn: 5.0, speed_kn: 6.0 }), ..boat };
    let passage =
        Passage { current: Some(&current), ..passage(&boat, &wind, &water, START, miles(24.0, 0.0)) };
    let plan = plan(&passage, Effort::Full).unwrap();
    assert_close(hours(&plan), 5.0, 0.005);
    assert!(plan.sailed.points.iter().all(|point| point.position.lon_deg.abs() < 0.01));
}

/// Going by way of a place 20 miles south takes longer than the straight line, but a band around
/// that way leaves no choice.
#[test]
fn a_band_keeps_the_boat_near_its_track() {
    let (boat, water) = (boat(), Land::default());
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let (finish, corner) = (miles(0.0, 60.0), miles(-20.0, 30.0));
    let distance_nm_of = |place: Position, a: Position, b: Position| {
        let (x, y) = ((place.lon_deg - a.lon_deg) * 60.0, (place.lat_deg - a.lat_deg) * 60.0);
        let (dx, dy) = ((b.lon_deg - a.lon_deg) * 60.0, (b.lat_deg - a.lat_deg) * 60.0);
        let share = ((x * dx + y * dy) / (dx * dx + dy * dy)).clamp(0.0, 1.0);
        (x - share * dx).hypot(y - share * dy)
    };
    for effort in [Effort::Full, Effort::Quick] {
        let band = Band::around(&[START, corner, finish], 3.0).unwrap();
        let passage = Passage { band: Some(&band), ..passage(&boat, &wind, &water, START, finish) };
        let plan = plan(&passage, effort).unwrap();
        for point in &plan.sailed.points {
            let off_nm = distance_nm_of(point.position, START, corner).min(distance_nm_of(
                point.position,
                corner,
                finish,
            ));
            assert!(off_nm < 3.6, "{off_nm} miles off");
        }
        // The corner can be cut by the width of the band, which saves less than a tenth.
        let speeds = boat.speeds.in_wind(12.0);
        let course_deg = 30.0_f64.atan2(20.0).to_degrees();
        let half_nm = 30.0_f64.hypot(20.0);
        let through_corner_h =
            half_nm / speeds.speed_kn(180.0 - course_deg) + half_nm / speeds.speed_kn(course_deg);
        assert!((0.9..1.0).contains(&(hours(&plan) / through_corner_h)), "{} h", hours(&plan));
    }
}

#[test]
fn a_boat_can_tack_inside_a_band() {
    let (boat, water) = (boat(), Land::default());
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let finish = miles(24.0, 0.0);
    let free = passage(&boat, &wind, &water, START, finish);
    let band = Band::around(&[START, finish], 2.0).unwrap();
    let (free, held) = (
        plan(&free, Effort::Full).unwrap(),
        plan(&Passage { band: Some(&band), ..free }, Effort::Full).unwrap(),
    );
    let tacks = held.sailed.summary().tacks;
    // One tack without the band. Inside it a board is at most 4 miles wide, and 12 have to be made.
    assert!(tacks >= 3, "{tacks} tacks");
    let extra_s = held.sailed.duration_s() - free.sailed.duration_s();
    assert!(extra_s < 0.01 * free.sailed.duration_s() + tacks as f64 * TACK_COST_S);
    assert!(held.sailed.points.iter().all(|point| point.position.lon_deg.abs() * 60.0 < 2.4));
}

/// Twelve knots made a third stronger are 16, for the speed and for the limits.
#[test]
fn a_wind_factor_counts_for_speed_and_limits() {
    let (boat, water) = (boat(), Land::default());
    let forecast = MadeUpWind(|_, _| (12.0, 0.0));
    let stronger = ScaledWind { wind: &forecast, factor: 4.0 / 3.0 };
    let limits = Limits { wind_kn: Some(15.0), ..Limits::NONE };
    let across = |wind: &dyn WindField| {
        let passage = Passage { limits: &limits, ..passage(&boat, wind, &water, START, miles(0.0, 39.0)) };
        let plan = plan(&passage, Effort::Full).unwrap();
        (hours(&plan), plan.sailed.broken_limits(&limits).len())
    };
    let (hours, broken) = across(&forecast);
    assert_close(hours, 39.0 / 11.0, 0.005);
    assert_eq!(broken, 0);
    let (hours, broken) = across(&stronger);
    assert_close(hours, 39.0 / 13.0, 0.005);
    assert_eq!(broken, 1);
}

#[test]
fn a_wind_factor_counts_for_gusts() {
    let gusty = ScaledWind { wind: &Rising, factor: 1.5 };
    let wind = gusty.wind(START, 0.0).unwrap();
    assert_eq!((wind.speed_kn, wind.gust_kn), (15.0, Some(30.0)));
}

#[test]
fn a_band_that_makes_no_sense_is_refused() {
    for distance_nm in [1e-9, 0.4, -1.0, f64::NAN, f64::INFINITY] {
        assert_eq!(Band::around(&[START], distance_nm).err(), Some(BandError::TooNarrow));
    }
    assert_eq!(Band::around(&[], 5.0).err(), Some(BandError::NoTrack));
}

/// Wind from the north that rises by a knot every hour, with gusts and waves in its first hours.
struct Rising;

impl WindField for Rising {
    fn wind(&self, _: Position, time_unix_s: f64) -> Option<Wind> {
        let hours = time_unix_s / HOUR_S;
        let gust_kn = (hours < 1.0).then_some(20.0 + hours);
        Some(Wind { speed_kn: 10.0 + hours, from_deg: 0.0, gust_kn })
    }

    fn end_unix_s(&self) -> f64 {
        FORECAST_END_S
    }
}

impl WaveField for Rising {
    fn waves(&self, _: Position, time_unix_s: f64) -> Option<Waves> {
        let hours = time_unix_s / HOUR_S;
        (hours < 2.0).then_some(Waves { height_m: 1.0 + hours, period_s: 8.0, to_east: 0.0, to_north: -1.0 })
    }
}

#[test]
fn a_summary_adds_up_the_track() {
    let (boat, water) = (boat(), Land::default());
    let across = Passage { waves: Some(&Rising), ..passage(&boat, &Rising, &water, START, miles(0.0, 40.0)) };
    let plan = plan(&across, Effort::Full).unwrap();
    let summary = plan.sailed.summary();
    assert_close(summary.sailed_nm, 40.0, 0.005);
    assert_close(summary.strongest_wind_kn, 10.0 + hours(&plan), 0.001);
    assert_close(summary.strongest_gust_kn.unwrap(), 21.0, 0.002);
    assert_close(summary.highest_waves_m.unwrap(), 3.0, 0.01);
    assert_eq!((summary.upwind_share, summary.motoring_hours), (0.0, 0.0));

    let steady = MadeUpWind(|_, _| (12.0, 0.0));
    let beat = plan_to(miles(24.0, 0.0), &boat, &steady).sailed;
    let summary = beat.summary();
    assert_eq!((summary.strongest_gust_kn, summary.highest_waves_m), (None, None));
    // Everything is sailed at the best angle to the wind, but for the time lost in the tacks.
    let speeds = boat.speeds.in_wind(12.0);
    let sailing_h = beat.duration_s() / HOUR_S - summary.tacks as f64 * TACK_COST_S / HOUR_S;
    assert_close(summary.sailed_nm, sailing_h * speeds.speed_kn(speeds.best_upwind_deg), 0.01);
    assert_close(summary.upwind_share, 1.0, 0.02);
    assert!(summary.tacks >= 1 && summary.gybes == 0);

    let run = plan_to(miles(-24.0, 0.0), &boat, &steady).sailed.summary();
    assert!(run.tacks == 0 && run.gybes >= 1);
}

/// The boat starts on port and goes east, which is sailed on port, or west, which is not.
#[test]
fn a_boat_that_is_sailing_has_to_turn() {
    let (boat, water) = (boat(), Land::default());
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let leg_s = 20.0 / boat.speeds.in_wind(12.0).speed_kn(90.0) * HOUR_S;
    for (east_nm, turns) in [(20.0, false), (-20.0, true)] {
        let passage =
            Passage { tack: Some(Tack::Port), ..passage(&boat, &wind, &water, START, miles(0.0, east_nm)) };
        let plan = plan(&passage, Effort::Full).unwrap();
        for time_s in [plan.sailed.duration_s(), plan.route.duration_s()] {
            let turning_s = time_s - leg_s;
            let expected_s = if turns { TACK_COST_S - 5.0..GYBE_COST_S + 5.0 } else { -5.0..5.0 };
            assert!(expected_s.contains(&turning_s), "{east_nm} miles: {turning_s} s");
        }
    }
}

/// The boat would come too late to get past the place where the wind dies. From behind the strip it is
/// better to sail around that.
#[test]
fn a_boat_that_falls_behind_looks_for_a_new_way() {
    let wind = MadeUpWind(strip_and_dying_wind);
    let (boat, water) = (boat(), Land::default());
    let passage = passage(&boat, &wind, &water, START, miles(0.0, 60.0));
    let route = find_route(&passage).unwrap();
    let held_on = sail(&passage, &route).unwrap();
    let plan = plan(&passage, Effort::Full).unwrap();
    assert!(hours(&plan) < held_on.duration_s() / HOUR_S - 1.0);
    let points = &plan.sailed.points;
    assert!(points.windows(2).all(|leg| leg[0].time_unix_s < leg[1].time_unix_s));
    assert!(points.windows(2).all(|leg| distance_nm(leg[0].position, leg[1].position) < 0.4));
}

/// The boat has less than a tenth of the time left when it is behind a strip like that. Without a new
/// plan it lies in the calm for more than 2 hours, and the way around is only a few miles longer.
#[test]
fn a_boat_that_falls_behind_near_the_finish_looks_for_a_new_way() {
    let wind = MadeUpWind(|place: Position, time_s: f64| {
        let (north_nm, east_nm) = (place.lat_deg * 60.0, place.lon_deg * 60.0);
        let is_strip = (500.0..501.0).contains(&east_nm);
        let is_late = time_s > 516.0 / 11.0 * HOUR_S;
        let dies = (511.0..514.0).contains(&east_nm) && north_nm.abs() < 3.0 && is_late;
        (if is_strip || dies { 1.0 } else { 12.0 }, 0.0)
    });
    let (boat, water) = (boat(), Land::default());
    let passage = passage(&boat, &wind, &water, START, miles(0.0, 525.0));
    let held_on = sail(&passage, &find_route(&passage).unwrap()).unwrap();
    let planned_h = hours(&plan(&passage, Effort::Full).unwrap());
    let held_on_h = held_on.duration_s() / HOUR_S;
    assert!(planned_h < held_on_h - 1.0, "{planned_h} {held_on_h}");
}

/// The forecast ends before the boat has sailed the first route, but after it arrives if it plans
/// again on the way. If it ends even before that, there is no answer.
#[test]
fn a_boat_that_would_outlast_the_forecast_plans_again() {
    let (boat, water) = (boat(), Land::default());
    let whole = MadeUpWind(strip_and_dying_wind);
    let passage = passage(&boat, &whole, &water, START, miles(0.0, 60.0));
    let route = find_route_with(&passage, Effort::Full).unwrap();
    let held_on_s = sail(&passage, &route).unwrap().duration_s();
    let planned_s = plan(&passage, Effort::Full).unwrap().sailed.duration_s();
    assert!(route.duration_s() < planned_s && planned_s < held_on_s);

    let with_end = |end_unix_s: f64| {
        let wind = EndingWind { wind: &whole, end_unix_s };
        plan(&Passage { wind: &wind, ..passage }, Effort::Full)
    };
    let end_s = 0.5 * (planned_s + held_on_s);
    let plan = with_end(end_s).unwrap();
    assert!(plan.sailed.duration_s() < end_s);
    assert!(plan.sailed.points.windows(2).all(|leg| leg[0].time_unix_s <= leg[1].time_unix_s));
    assert!(matches!(
        with_end(route.duration_s() + 1.0),
        Err(PlanError::Sail(SailError::ForecastEnds) | PlanError::Route(_))
    ));
}

/// Strips of calm half a mile wide, this far apart, in a wind that turns and changes its strength.
fn strips_of_calm(
    apart_nm: f64,
    first_nm: f64,
    turn: f64,
) -> MadeUpWind<impl Fn(Position, f64) -> (f64, f64)> {
    MadeUpWind(move |place: Position, time_s: f64| {
        let (east_nm, north_nm) = (place.lon_deg * 60.0, place.lat_deg * 60.0);
        let is_strip = (east_nm + 0.4 * north_nm + first_nm).rem_euclid(apart_nm) < 0.5;
        let phase = turn + 0.1 * east_nm - 0.07 * north_nm + 0.8 * time_s / HOUR_S;
        (if is_strip { 1.0 } else { 11.0 + 4.0 * phase.sin() }, (70.0 * phase.cos()).rem_euclid(360.0))
    })
}

/// Narrow strips of calm make the boat late again and again. A new plan is only taken if the boat
/// gets there sooner, and a tack or gybe at its start costs as much as any other.
#[test]
fn new_plans_gain_time_and_count_their_first_turn() {
    let (boat, water) = (boat(), Land::default());
    let wind = strips_of_calm(9.0, 7.0, 7.0);
    let passage = passage(&boat, &wind, &water, START, miles(29.996, 0.504));
    let mut has_gained = false;
    for effort in [Effort::Full, Effort::Quick] {
        let held_on = sail(&passage, &find_route_with(&passage, effort).unwrap()).unwrap();
        let plan = plan(&passage, effort).unwrap();
        assert!(plan.sailed.duration_s() <= held_on.duration_s());
        has_gained |= plan.sailed.duration_s() < held_on.duration_s();
        let legs = plan.sailed.points.windows(2);
        for turn in legs.filter(|leg| leg[0].tack != leg[1].tack) {
            assert!(turn[1].time_unix_s - turn[0].time_unix_s > TACK_COST_S, "{effort:?}");
        }
    }
    assert!(has_gained);
}

/// Here the first new plan gains nothing either, because the boat gets caught in the next strip, but the plan after
/// it does. The boat must not give up in between.
#[test]
fn a_new_plan_that_gains_nothing_is_not_the_last() {
    let (boat, water) = (boat(), Land::default());
    let wind = strips_of_calm(6.0, 0.0, 0.0);
    let passage = passage(&boat, &wind, &water, START, miles(29.996, 0.504));
    let searched_s = find_route_with(&passage, Effort::Quick).unwrap().duration_s();
    let planned_s = plan(&passage, Effort::Quick).unwrap().sailed.duration_s();
    assert!(planned_s < 1.25 * searched_s, "{planned_s} s against {searched_s}");
}

/// Winds that turn and change their strength from place to place and from hour to hour.
#[test]
fn a_quick_search_is_close_to_the_full_one() {
    let (boat, water) = (boat(), Land::default());
    let mut errors = Vec::new();
    for (east_nm, north_nm) in [(60.0, 0.0), (40.0, 60.0), (-150.0, 80.0), (-200.0, -300.0)] {
        for turn in [0.0, 2.0, 4.0] {
            let wind = MadeUpWind(move |place: Position, time_s: f64| {
                let phase = turn + place.lat_deg + 0.7 * place.lon_deg - 0.1 * time_s / HOUR_S;
                (12.0 + 5.0 * phase.sin(), (60.0 * (0.6 * phase + 1.0).cos()).rem_euclid(360.0))
            });
            let passage = passage(&boat, &wind, &water, START, miles(north_nm, east_nm));
            let [full, quick] =
                [Effort::Full, Effort::Quick].map(|effort| hours(&plan(&passage, effort).unwrap()));
            errors.push(quick / full - 1.0);
        }
    }
    let average = errors.iter().sum::<f64>() / errors.len() as f64;
    assert!(errors.iter().all(|error| error.abs() < 0.02), "{errors:?}");
    assert!(average < 0.01, "{average}");
}

/// For 3 hours there is hardly any wind, and then the boat needs 24 miles at 11 knots. It drifts to
/// the end of its first legs at once, which is far off the time of the search. A new plan from the
/// same place at the same time would be the same again. With limits every new plan is taken, even if
/// it is no better.
#[test]
fn a_boat_in_a_calm_does_not_plan_for_ever() {
    let (boat, water) = (boat(), Land::default());
    let limits = Limits { wind_kn: Some(11.5), ..Limits::NONE };
    for calm_kn in [0.0, 0.02, 0.06] {
        let wind =
            MadeUpWind(move |_, time_s: f64| (if time_s < 3.0 * HOUR_S { calm_kn } else { 12.0 }, 0.0));
        let passage = Passage { limits: &limits, ..passage(&boat, &wind, &water, START, miles(0.0, 24.0)) };
        assert_close(hours(&plan(&passage, Effort::Quick).unwrap()), 3.0 + 24.0 / 11.0, 0.02);
    }

    // Plans like that would use up all that it may make before it gets to where a new one helps.
    let wind = MadeUpWind(|place: Position, time_s: f64| {
        let sailing_s = time_s - 3.0 * HOUR_S;
        if sailing_s < 0.0 { (0.02, 0.0) } else { strip_and_dying_wind(place, sailing_s) }
    });
    let passage = passage(&boat, &wind, &water, START, miles(0.0, 60.0));
    let held_on = sail(&passage, &find_route_with(&passage, Effort::Quick).unwrap()).unwrap();
    let planned_h = hours(&plan(&Passage { limits: &limits, ..passage }, Effort::Quick).unwrap());
    let held_on_h = held_on.duration_s() / HOUR_S;
    assert!(planned_h < held_on_h - 0.1, "{planned_h} {held_on_h}");
}

/// The boat is close to the end of a leg, but to leeward of it and of the coast that goes on to the
/// north. It has to tack up to the end, about a mile, and then it has 10 miles to the west at 11 knots.
/// It must not go back and forth at the shore for hours.
#[test]
fn a_boat_to_leeward_of_its_leg_beats_along_a_coast() {
    let boat = boat();
    let coast = [(5.0, -0.85), (-5.0, 0.91), (-5.0, 6.0), (5.0, 6.0)];
    let coast = Land::new(vec![coast.map(|(north_nm, east_nm)| miles(north_nm, east_nm)).to_vec()]);
    let finish = miles(0.0, -10.0);
    let point =
        |position: Position, hour: f64, tack: Tack| RoutePoint { position, time_unix_s: hour * HOUR_S, tack };
    let points = vec![
        point(miles(-4.77, -7.63), 0.0, Tack::Port),
        point(START, 1.0, Tack::Port),
        point(finish, 2.0, Tack::Starboard),
    ];
    let route = Route { points, corners: Vec::new() };
    for (north_nm, east_nm) in [(-0.3, -0.11), (-0.34, -0.05), (-0.42, -0.08)] {
        for wind_from_deg in [350.0, 0.0] {
            let wind = MadeUpWind(move |_, _| (12.0, wind_from_deg));
            let passage = passage(&boat, &wind, &coast, miles(north_nm, east_nm), finish);
            let sailed = sail(&passage, &route).unwrap();
            let (summary, sailed_h) = (sailed.summary(), sailed.duration_s() / HOUR_S);
            assert!(summary.tacks + summary.gybes <= 7, "wind from {wind_from_deg}: {summary:?}");
            assert!(sailed_h < 1.25, "wind from {wind_from_deg}: {sailed_h} h");
            let legs = sailed.points.windows(2);
            assert_eq!(legs.filter(|leg| coast.is_crossed(leg[0].position, leg[1].position)).count(), 0);
        }
    }
}

/// A leg of a tenth of a mile leads east, close to the north shore of an island, as at Cape Sable Island.
/// The wind is 60 to 75 degrees off it. On starboard tack the boat gets away from the shore but not along the leg,
/// and on port tack it runs into the island. It must not turn back to the island again and again. About
/// 5.5 miles to windward at 4.8 knots take a little more than an hour, and the current adds to that.
#[test]
fn a_boat_does_not_tack_back_towards_an_island() {
    let boat = boat();
    let north_shore = [(-0.067, -0.057), (-0.016, -0.101), (-0.013, -0.068), (-0.002, 0.025), (-0.021, 0.08)];
    let south = [(-0.288, 0.136), (-0.5, 0.2), (-0.9, 0.02), (-0.75, -0.22), (-0.55, -0.064)];
    let west_bay = [(-0.35, 0.029), (-0.19, 0.0)];
    let shore = [&north_shore[..], &south, &west_bay].concat();
    let island = Land::new(vec![shore.iter().map(|&(north_nm, east_nm)| miles(north_nm, east_nm)).collect()]);
    let places = [(0.48, -1.3), (0.0, 0.0), (0.0, 0.1), (-0.65, 1.05), (-1.0, 5.0)];
    let places = places.map(|(north_nm, east_nm)| miles(north_nm, east_nm));
    let points = places.iter().zip(0..).map(|(&position, leg)| {
        let time_unix_s = f64::from(leg) * 0.5 * HOUR_S;
        RoutePoint { position, time_unix_s, tack: Tack::Port }
    });
    let route = Route { points: points.collect(), corners: Vec::new() };
    let steep = [(16.0, 59.0, 1.5), (12.0, 60.0, 0.5), (12.0, 63.0, 0.0)];
    // Here the boat does not point higher than usual, so nothing else keeps it from tacking ashore.
    let flat = [(20.0, 66.0, 0.7), (20.0, 68.0, 0.7), (16.0, 74.0, 0.0)];
    for (wind_kn, from_deg, against_kn) in steep.into_iter().chain(flat) {
        let wind = MadeUpWind(move |_, _| (wind_kn, from_deg));
        let current = SteadyCurrent(Current { east_kn: -against_kn, north_kn: 0.0 });
        let passage = passage(&boat, &wind, &island, places[0], places[4]);
        let sailed = sail(&Passage { current: Some(&current), ..passage }, &route).unwrap();
        let sailed_h = sailed.duration_s() / HOUR_S;
        assert!(sailed_h < 2.0, "wind from {from_deg}: {sailed_h} h");
        let legs = sailed.points.windows(2);
        assert_eq!(legs.filter(|leg| island.is_crossed(leg[0].position, leg[1].position)).count(), 0);
    }
}

/// A rock lies on the way, 10 miles downwind to the east at 149 degrees to the wind. The way around it is
/// short and takes a few turns. After that the boat has to go back to the tack of its leg, because on the other one it can
/// only go 31 degrees to the side.
#[test]
fn a_boat_goes_back_to_its_tack_behind_a_rock() {
    let boat = boat();
    let finish = miles(10.0, 10.0);
    let point =
        |position: Position, hour: f64| RoutePoint { position, time_unix_s: hour * HOUR_S, tack: Tack::Port };
    let points = vec![point(START, 0.0), point(miles(0.0, 10.0), 1.3), point(finish, 2.3)];
    let route = Route { points, corners: Vec::new() };
    let wind = MadeUpWind(|_, _| (12.0, 301.0));
    let duration_s = |land: &Land| {
        let passage = passage(&boat, &wind, land, START, finish);
        let sailed = sail(&passage, &route).unwrap();
        let legs = sailed.points.windows(2);
        assert_eq!(legs.filter(|leg| land.is_crossed(leg[0].position, leg[1].position)).count(), 0);
        sailed.duration_s()
    };
    let free_s = duration_s(&Land::default());
    for (south_nm, north_nm) in [(-0.05, 0.05), (-0.02, 0.1), (-0.1, 0.02), (-0.15, 0.05), (-0.05, 0.15)] {
        let rock = [(south_nm, 2.0), (north_nm, 2.0), (north_nm, 2.1), (south_nm, 2.1)];
        let rock = Land::new(vec![rock.map(|(north_nm, east_nm)| miles(north_nm, east_nm)).to_vec()]);
        let extra_s = duration_s(&rock) - free_s;
        assert!(extra_s < 900.0, "rock from {south_nm} to {north_nm}: {extra_s} s");
    }
}

/// Here a longer rock is still beside the boat when the other tack points better at the end of the leg.
/// If the boat tacks towards the rock all the same, it has to turn off again at once, and it goes back
/// and forth for 4 to 5 hours. The way is 20 miles at 9 to 11 knots, and there are 3 hours for it.
#[test]
fn a_boat_does_not_tack_back_into_a_rock() {
    let (boat, finish) = (boat(), miles(10.0, 10.0));
    let point =
        |position: Position, hour: f64| RoutePoint { position, time_unix_s: hour * HOUR_S, tack: Tack::Port };
    let points = vec![point(START, 0.0), point(miles(0.0, 10.0), 1.3), point(finish, 2.3)];
    let route = Route { points, corners: Vec::new() };
    for (wind_from_deg, rock) in [
        (291.9, [(-0.073, 1.259), (0.268, 0.85), (0.268, 2.264), (-0.073, 2.673)]),
        (299.3, [(-0.143, 2.113), (0.493, 1.833), (0.493, 3.22), (-0.143, 3.5)]),
    ] {
        let wind = MadeUpWind(move |_, _| (12.0, wind_from_deg));
        let rock = Land::new(vec![rock.map(|(north_nm, east_nm)| miles(north_nm, east_nm)).to_vec()]);
        let sailed_h =
            sail(&passage(&boat, &wind, &rock, START, finish), &route).unwrap().duration_s() / HOUR_S;
        assert!(sailed_h < 3.0, "wind from {wind_from_deg}: {sailed_h} h");
    }
}

/// The boat beats out of a channel that is 160 meters wide and closed behind it. The first steps all end on
/// land. With shorter ones the wide cells of the quick search would let one tack throw out the other.
#[test]
fn a_quick_search_finds_the_way_out_of_a_narrow_channel() {
    const HALF_NM: f64 = 0.044;
    const LENGTH_NM: f64 = 2.834;
    let side = |east: f64| {
        vec![(-0.3, east * HALF_NM), (LENGTH_NM, east * HALF_NM), (LENGTH_NM, east), (-0.3, east)]
    };
    let end = vec![(-0.3, -1.0), (-0.3, 1.0), (-0.6, 1.0), (-0.6, -1.0)];
    let shape = |shape: Vec<(f64, f64)>| shape.into_iter().map(|(north, east)| miles(north, east)).collect();
    let land = Land::new([side(-1.0), side(1.0), end].map(shape).to_vec());
    let (boat, wind) = (boat(), MadeUpWind(|_, _| (12.0, 8.5)));
    let passage = passage(&boat, &wind, &land, START, miles(LENGTH_NM + 3.0, 0.0));
    let [full_s, quick_s] =
        [Effort::Full, Effort::Quick].map(|effort| find_route_with(&passage, effort).unwrap().duration_s());
    assert_close(quick_s, full_s, 0.1);
}

/// Two banks, this far on either side of a way that starts at the start and has this bearing.
fn canal(length_nm: f64, half_nm: f64, bearing_deg: f64) -> Land {
    let (sin, cos) = bearing_deg.to_radians().sin_cos();
    let place = |along_nm: f64, right_nm: f64| {
        miles(along_nm * cos - right_nm * sin, along_nm * sin + right_nm * cos)
    };
    let bank = |near_nm: f64, far_nm: f64| {
        vec![place(-0.5, near_nm), place(length_nm, near_nm), place(length_nm, far_nm), place(-0.5, far_nm)]
    };
    Land::new(vec![bank(half_nm, 1.0), bank(-half_nm, -1.0)])
}

/// A canal of 90 meters leads 3 degrees closer to the wind than is best, and the route goes straight through
/// it. At 3 of the 15 degrees to a standstill the boat has 4 fifths of its speed. If it did not point as high as
/// the route, it would be at the bank to leeward after a mile, and would go back and forth there.
#[test]
fn a_boat_points_as_high_as_its_leg() {
    let (boat, wind) = (boat(), MadeUpWind(|_, _| (12.0, 0.0)));
    let speeds = boat.speeds.in_wind(12.0);
    let canal_deg = speeds.best_upwind_deg - 3.0;
    let banks = canal(5.0, 0.025, canal_deg);
    let (sin, cos) = canal_deg.to_radians().sin_cos();
    let (mouth, finish) = (miles(5.0 * cos, 5.0 * sin), miles(5.0 * cos, 5.0 * sin + 5.0));
    let canal_h = 5.0 / (0.8 * speeds.speed_kn(speeds.best_upwind_deg));
    let by_hand_h = canal_h + 5.0 / speeds.speed_kn(90.0);
    let point = |position, hours: f64| RoutePoint { position, time_unix_s: hours * HOUR_S, tack: Tack::Port };
    let points = vec![point(START, 0.0), point(mouth, canal_h), point(finish, by_hand_h)];
    let route = Route { points, corners: Vec::new() };
    let sailed = sail(&passage(&boat, &wind, &banks, START, finish), &route).unwrap();
    assert_close(sailed.duration_s() / HOUR_S, by_hand_h, 0.01);
    let legs = sailed.points.windows(2);
    assert_eq!(legs.filter(|leg| banks.is_crossed(leg[0].position, leg[1].position)).count(), 0);
}

/// A leg passes the corner of some land, by less than a meter up to 180 meters, and the boat starts up to
/// 90 meters to its side. So the end of the leg is often just out of sight. The boat may lose some minutes
/// there, but it must not turn back to the last place that it could see, or it stays there for hours.
/// This is at 40 degrees north, because on the equator the shortest way is also straight on the chart. Here
/// the two lie some meters apart, which is enough to hide the next place.
#[test]
fn a_boat_gets_past_land_right_beside_its_leg() {
    let (boat, free) = (boat(), Land::default());
    let mut random = Random(1);
    let mut passed = 0;
    for number in 0..500 {
        let (sin, cos) = random.between(0.0, 360.0).to_radians().sin_cos();
        let place = |along_nm: f64, right_nm: f64| {
            let (north_nm, east_nm) = (along_nm * cos - right_nm * sin, along_nm * sin + right_nm * cos);
            at(40.0 + north_nm / 60.0, east_nm / 60.0 / 40_f64.to_radians().cos())
        };
        let leg_nm = random.between(5.0, 30.0);
        let (corner_nm, half_nm) = (random.between(0.4, 0.9) * leg_nm, random.between(0.05, 1.5));
        let beside_nm = 10_f64.powf(random.between(-4.0, -1.0));
        let mut shore_nm = || beside_nm + random.between(0.0, 1.0);
        let shape = [
            place(corner_nm, beside_nm),
            place(corner_nm + half_nm, shore_nm()),
            place(corner_nm + half_nm, 3.0),
            place(corner_nm - half_nm, 3.0),
            place(corner_nm - half_nm, shore_nm()),
        ];
        let land = Land::new(vec![shape.to_vec()]);
        let [from, to, finish] = [0.0, leg_nm, leg_nm + 5.0].map(|along_nm| place(along_nm, 0.0));
        if land.is_crossed(from, to) {
            continue;
        }
        passed += 1;
        // Across the wind, so the boat never has to tack.
        let leg_deg = sin.atan2(cos).to_degrees();
        let wind = MadeUpWind(move |_, _| (12.0, leg_deg + 90.0));
        let point =
            |position, hour: f64| RoutePoint { position, time_unix_s: hour * HOUR_S, tack: Tack::Starboard };
        let points = vec![point(from, 0.0), point(to, leg_nm / 11.0), point(finish, (leg_nm + 5.0) / 11.0)];
        let route = Route { points, corners: Vec::new() };
        let start = place(0.0, random.between(-0.05, 0.05));
        let sailed = |land: &Land| sail(&passage(&boat, &wind, land, start, finish), &route).unwrap();
        let track = sailed(&land);
        let lost_s = track.duration_s() - sailed(&free).duration_s();
        assert!(lost_s < 900.0, "leg {number}: {lost_s} s, {:?}", track.summary());
        assert!(!track.points.windows(2).any(|leg| land.is_crossed(leg[0].position, leg[1].position)));
    }
    assert!(passed > 300, "{passed}");
}

/// The way goes 10 miles north, a bit to the east and back again. Between both long legs there is a
/// strip outside the band that is narrower than a step.
#[test]
fn a_band_is_not_left_across_a_narrow_strip() {
    let (boat, water) = (boat(), Land::default());
    let wind = MadeUpWind(|_, _| (12.0, 270.0));
    let finish = miles(0.0, 2.3);
    let band = Band::around(&[START, miles(10.0, 0.0), miles(10.0, 2.3), finish], 1.0).unwrap();
    let passage = Passage { band: Some(&band), ..passage(&boat, &wind, &water, START, finish) };
    // At least 9 miles north and 9 miles south at 11 knots.
    let sailed_h = hours(&plan(&passage, Effort::Full).unwrap());
    assert!(sailed_h > 18.0 / 11.0, "{sailed_h}");
}

/// The way goes 40 miles north and 40 miles east. Every point of the track has to be in the band,
/// also in one so narrow that a step of the search would leave it.
#[test]
fn a_band_is_not_left_between_two_steps() {
    let (boat, water) = (boat(), Land::default());
    let wind = MadeUpWind(|_, _| (12.0, 270.0));
    let (corner, finish) = (miles(40.0, 0.0), miles(40.0, 40.0));
    for (width_nm, effort) in [(1.0, Effort::Full), (2.0, Effort::Quick), (5.0, Effort::Full)] {
        let band = Band::around(&[START, corner, finish], width_nm).unwrap();
        let passage = Passage { band: Some(&band), ..passage(&boat, &wind, &water, START, finish) };
        let plan = plan(&passage, effort).unwrap();
        for point in &plan.sailed.points {
            let (north_nm, east_nm) = (point.position.lat_deg * 60.0, point.position.lon_deg * 60.0);
            let off_nm = east_nm.abs().max(-north_nm).min((40.0 - north_nm).abs().max(-east_nm));
            assert!(off_nm < 1.05 * width_nm, "{off_nm} miles off in a band of {width_nm}");
        }
        // The way over water has to lead the search around the corner too.
        let near_corner = |place: &Position| distance_nm(*place, corner) < 1.5 * width_nm;
        assert!(plan.route.corners.iter().any(near_corner));
    }
}

/// A band over an ocean along two points only. The great circle between them goes 300 miles north
/// of the straight line on a chart.
#[test]
fn a_band_follows_the_great_circle() {
    let (boat, water) = (boat(), Land::default());
    let wind = MadeUpWind(|_, _| (12.0, 0.0));
    let (start, finish) = (at(45.0, -10.0), at(45.0, -60.0));
    let band = Band::around(&[start, finish], 60.0).unwrap();
    let passage = Passage { band: Some(&band), ..passage(&boat, &wind, &water, start, finish) };
    let plan = plan(&passage, Effort::Quick).unwrap();
    let furthest_north_deg =
        plan.sailed.points.iter().map(|point| point.position.lat_deg).fold(0.0, f64::max);
    assert!((46.7..48.9).contains(&furthest_north_deg), "{furthest_north_deg}");
}

/// Across 6 knots of wind the boat sails 6 knots, and closer to the wind it is slower than 5. The
/// engine gives 7. Whoever looks for a slow heading could then motor in zigzags.
#[test]
fn the_boat_does_not_look_for_slow_headings_to_start_the_engine() {
    let boat = Boat { motoring: Some(Motoring { below_kn: 5.0, speed_kn: 7.0 }), ..boat() };
    let light = MadeUpWind(|_, _| (6.0, 0.0));
    let across = plan_to(miles(0.0, 20.0), &boat, &light);
    // In the last meters the finish can be in any direction, also straight into the wind.
    assert!(across.sailed.summary().motoring_hours < 0.02);
    assert_close(hours(&across), 20.0 / boat.speeds.in_wind(6.0).speed_kn(90.0), 0.005);
}

/// The boat has fallen 0.2 miles below its leg, right behind a pier that ends just south of the leg.
/// With the wind from the north it has to beat up to the end of the pier. A crew that only looks for
/// a clear heading for the next minute goes back and forth in front of it.
#[test]
fn a_boat_below_its_leg_gets_around_a_pier() {
    let boat = boat();
    let pier = [(-3.0, 1.0), (-0.02, 1.0), (-0.02, 1.02), (-3.0, 1.02)];
    let pier = Land::new(vec![pier.map(|(north_nm, east_nm)| miles(north_nm, east_nm)).to_vec()]);
    for wind_from_deg in [340.0, 0.0, 20.0] {
        let wind = MadeUpWind(move |_, _| (12.0, wind_from_deg));
        let passage = passage(&boat, &wind, &pier, miles(-0.2, 0.9), miles(0.0, 5.0));
        let point = |east_nm: f64, time_unix_s: f64| RoutePoint {
            position: miles(0.0, east_nm),
            time_unix_s,
            tack: Tack::Port,
        };
        let points = vec![point(0.0, 0.0), point(5.0, 0.6 * HOUR_S)];
        let sailed = sail(&passage, &Route { points, corners: Vec::new() }).unwrap();
        let summary = sailed.summary();
        assert!(summary.tacks + summary.gybes <= 5, "wind from {wind_from_deg}: {summary:?}");
        assert!(sailed.duration_s() < 0.6 * HOUR_S);
        let legs = sailed.points.windows(2);
        assert_eq!(legs.filter(|leg| pier.is_crossed(leg[0].position, leg[1].position)).count(), 0);
    }
}
